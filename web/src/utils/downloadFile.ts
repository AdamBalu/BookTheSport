import { http } from 'src/common/http'

// A signed-in download: the shared client fetches the file with the bearer, the browser saves it as `filename`.
export const downloadFile = async (url: string, filename: string) => {
  const { data } = await http.get<Blob>(url, { responseType: 'blob' })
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
