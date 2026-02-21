FROM node:18-alpine

# Crear directorio de la aplicación
WORKDIR /app

# Copiar archivos de dependencias
COPY package*.json ./

# Instalar dependencias
RUN npm install --production

# Copiar el resto de la aplicación
COPY . .

# Crear directorio para datos persistentes
RUN mkdir -p /app/data
VOLUME /app/data

# Exponer puerto para la autenticación OAuth
EXPOSE 9877

# Configurar variables de entorno por defecto
ENV NODE_ENV=production \
    LOG_LEVEL=info \
    AUTH_PORT=9877 \
    RATE_LIMIT_DELAY=1000 \
    MAX_RECONNECT_ATTEMPTS=10 \
    RECONNECT_INTERVAL=5000 \
    VALIDATION_DELAY=0

# Comando para iniciar la aplicación
CMD ["npm", "start"]
#CMD ["npm", "run", "setup-auth"]