FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# next build inlines this into the browser bundle and the CSP, so it must be set here, not at run time.
# It is the address the browser uses to reach the API, not the Compose service name.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm run build && chown -R node:node .next
USER node
CMD ["npm", "start"]
