import { HttpStatus, Injectable } from '@nestjs/common'
import sharp, { Metadata } from 'sharp'

import { DocumentKind } from '../../generated/prisma'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { rasteriseSvg } from './svg-rasteriser'
import { sanitiseSvg, SvgNotSupported } from './svg-sanitiser'

/** The Document kinds that are images re-encoded by this pipeline. */
export type ImageDocumentKind = Extract<DocumentKind, 'centre_logo' | 'centre_photo' | 'centre_map'>

type InputFormat = 'svg' | 'png' | 'jpeg' | 'webp'
type OutputFormat = 'png' | 'webp'

export interface ProcessedImage {
  bytes: Buffer
  contentType: 'image/png' | 'image/webp'
  extension: OutputFormat
  width: number
  height: number
}

interface ImageRule {
  inputs: readonly InputFormat[]
  maxBytes: number
  /** A raster input must be at least this long on its longer side; SVG is rasterised to `maxSide`. */
  minLongSide: number
  /** The output fits inside `maxSide` × `maxSide`. */
  maxSide: number
  output: OutputFormat
}

const MB = 1024 * 1024

/** Design §3. The map image is rendered by the api itself (A3) and only re-encoded here. */
const RULES: Record<ImageDocumentKind, ImageRule> = {
  centre_logo: {
    inputs: ['svg', 'png', 'jpeg', 'webp'],
    maxBytes: 2 * MB,
    minLongSide: 512,
    maxSide: 1024,
    output: 'png',
  },
  centre_photo: { inputs: ['png', 'jpeg', 'webp'], maxBytes: 10 * MB, minLongSide: 800, maxSide: 2400, output: 'webp' },
  centre_map: { inputs: ['png', 'webp'], maxBytes: 2 * MB, minLongSide: 1, maxSide: 2400, output: 'webp' },
}

/** The largest upload of this kind: the upload interceptor's limit agrees with the pipeline's. */
export const maxUploadBytes = (kind: ImageDocumentKind): number => RULES[kind].maxBytes

/** Review Focus 1: a decompression bomb is refused before it is decoded. */
const MAX_INPUT_PIXELS = 50_000_000
const PHOTO_WEBP_QUALITY = 80

const CONTENT_TYPES: Record<OutputFormat, ProcessedImage['contentType']> = {
  png: 'image/png',
  webp: 'image/webp',
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff])
const RIFF = Buffer.from('RIFF', 'ascii')
const WEBP = Buffer.from('WEBP', 'ascii')
const UTF8_BOM = '﻿'

/** Markup first, with an `<svg` element somewhere: anything else is not an SVG upload (the parser decides the rest). */
const MARKUP_START = /^\s*</
const SVG_ELEMENT = /<svg[\s>]/

const fileTypeNotAllowed = () =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.FILE_TYPE_NOT_ALLOWED, 'This file type is not allowed.')
const imageUnreadable = () =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.IMAGE_UNREADABLE, 'The image cannot be read.')

function detectFormat(bytes: Buffer): InputFormat | null {
  if (bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return 'png'
  if (bytes.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) return 'jpeg'
  if (bytes.subarray(0, 4).equals(RIFF) && bytes.subarray(8, 12).equals(WEBP)) return 'webp'
  const text = bytes.toString('utf8')
  return MARKUP_START.test(text.startsWith(UTF8_BOM) ? text.slice(1) : text) && SVG_ELEMENT.test(text) ? 'svg' : null
}

/**
 * Every uploaded image is decoded and re-encoded here (ADR-0025 draft): the type comes from the bytes, never from the
 * declared mime type; EXIF orientation is applied and all metadata (GPS, camera, comments) is dropped. SVG is parsed,
 * rebuilt from an allowlist and rasterised in a child process with a time limit (`svg-sanitiser`, `svg-rasteriser`);
 * the original markup is never kept or rendered.
 */
@Injectable()
export class ImagePipeline {
  async process(kind: ImageDocumentKind, bytes: Buffer): Promise<ProcessedImage> {
    const rule = RULES[kind]
    if (bytes.length > rule.maxBytes) {
      throw new AppException(HttpStatus.PAYLOAD_TOO_LARGE, ErrorCodeEnum.FILE_TOO_LARGE, 'The file is too large.')
    }
    const format = detectFormat(bytes)
    if (!format || !rule.inputs.includes(format)) throw fileTypeNotAllowed()

    // From here on an SVG is the PNG its render produced, already at the output size.
    const source = format === 'svg' ? await this.rasteriseSvg(bytes, rule.maxSide) : bytes
    const { width, height } = await this.readSize(source, format === 'svg' ? 'png' : format)
    if (format !== 'svg' && Math.max(width, height) < rule.minLongSide) {
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.IMAGE_TOO_SMALL, 'The image is too small.')
    }
    try {
      const image = sharp(source, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate()
        .resize({ width: rule.maxSide, height: rule.maxSide, fit: 'inside', withoutEnlargement: true })
      const encoded =
        rule.output === 'png' ? image.png({ compressionLevel: 9 }) : image.webp({ quality: PHOTO_WEBP_QUALITY })
      const { data, info } = await encoded.toBuffer({ resolveWithObject: true })
      return {
        bytes: data,
        contentType: CONTENT_TYPES[rule.output],
        extension: rule.output,
        width: info.width,
        height: info.height,
      }
    } catch {
      throw imageUnreadable()
    }
  }

  /** Refused when outside the allowlist, when the render fails, or when it runs out of time. */
  private async rasteriseSvg(bytes: Buffer, maxSide: number): Promise<Buffer> {
    let svg: Buffer | null
    try {
      svg = sanitiseSvg(bytes)
    } catch (err) {
      if (!(err instanceof SvgNotSupported)) throw err
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.SVG_NOT_SUPPORTED, err.message, [err.reason])
    }
    if (!svg) throw imageUnreadable()
    try {
      return await rasteriseSvg(svg, maxSide, MAX_INPUT_PIXELS)
    } catch {
      throw imageUnreadable()
    }
  }

  /** The decoder must agree with the magic bytes, and a raster must stay under the pixel limit before decoding. */
  private async readSize(bytes: Buffer, format: InputFormat): Promise<{ width: number; height: number }> {
    let metadata: Metadata
    try {
      metadata = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
    } catch {
      throw imageUnreadable()
    }
    const { width, height } = metadata
    if (metadata.format !== format || !width || !height || width * height > MAX_INPUT_PIXELS) throw imageUnreadable()
    return { width, height }
  }
}
