FROM node:18-alpine
WORKDIR /app
# Copiamos solo los archivos de dependencias primero para optimizar la caché de Docker
COPY package*.json ./
RUN npm install
# Luego copiamos el resto del código
COPY . .
EXPOSE 3001
CMD ["npm", "start"]