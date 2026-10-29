FROM node:24-alpine

ENV NODE_ENV production
ENV TZ UTC

COPY dist/ ./dist
COPY generated/ ./generated/
COPY node_modules/ ./node_modules/

USER 1000:1000

CMD [ "node", "dist/main.js" ]
