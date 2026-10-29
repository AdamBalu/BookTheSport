import { defineConfig } from 'orval'

export default defineConfig({
  api: {
    input: { target: '../api/openapi.json' }, // the committed spec artifact; the api regenerates it on contract change
    output: {
      mode: 'tags-split',
      target: 'src/api/endpoints',
      schemas: 'src/api/model',
      client: 'react-query',
      httpClient: 'axios',
      mock: true, // MSW handlers generated beside each endpoint file
      clean: true,
      override: {
        mutator: { path: 'src/common/http.ts', name: 'customInstance' },
      },
    },
  },
  apiZod: {
    input: { target: '../api/openapi.json' },
    output: {
      mode: 'tags-split',
      client: 'zod',
      target: 'src/api/zod',
      fileExtension: '.zod.ts',
    },
  },
})
