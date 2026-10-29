# The unprivileged variant runs as uid 101 with writable cache/pid paths; stock nginx:alpine fails as non-root.
FROM nginxinc/nginx-unprivileged:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY dist/ /usr/share/nginx/html
