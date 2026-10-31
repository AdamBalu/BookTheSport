import { defineConfig } from 'orval'

export default defineConfig({
  api: {
    input: { target: '../api/openapi.json' }, // the committed spec artifact; the api regenerates it on contract change
    output: {
      mode: 'tags-split',
      target: 'src/api/endpoints',
      schemas: 'src/api/model',
      client: 'react-query',
      headers: true,
      httpClient: 'axios',
      mock: true, // MSW handlers generated beside each endpoint file
      clean: true,
      override: {
        mutator: { path: 'src/common/http.ts', name: 'customInstance' },
        // Search and list are reads sent as POST so personal data never travels in a URL.
        operations: {
          CustomerSearch_find: { query: { useQuery: true, useMutation: false } },
          CustomerList_getAll: { query: { useQuery: true, useMutation: false } },
          Quotes_deskQuote: { query: { useQuery: true, useMutation: false } },
        },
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
