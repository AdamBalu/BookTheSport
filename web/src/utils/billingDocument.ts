export const myDocumentPath = (id: string) => `/me/billing-documents/${id}/pdf`

// A series pattern may hold a "/", which a file name may not.
export const documentFileName = (number: string) => `${number.replace(/[^\w.-]+/g, '-')}.pdf`
