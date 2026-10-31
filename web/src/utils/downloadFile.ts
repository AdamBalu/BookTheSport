import { http } from 'src/common/http'

// A signed-in download: the shared client fetches the file with the bearer, the browser saves it as `filename`.
const saveFile = (data: Blob, filename: string) => {
  const href = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
  // Firefox starts the save after the click returns; the URL must outlive this task.
  setTimeout(() => {
    URL.revokeObjectURL(href)
  })
}

export const downloadFile = async (url: string, filename: string) => {
  const { data } = await http.get<Blob>(url, { responseType: 'blob' })
  saveFile(data, filename)
}

// The same for a file the api builds from a posted filter; answers the file, for what the page says about it.
export const downloadPostedFile = async (url: string, body: unknown, filename: string) => {
  const { data } = await http.post<Blob>(url, body, { responseType: 'blob' })
  saveFile(data, filename)
  return data
}
