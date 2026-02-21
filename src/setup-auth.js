import dotenv from 'dotenv';
import express from 'express';
import { TokenManager } from './services/token-manager.js';
import { AniListClient } from './services/anilist-client.js';
import { Logger } from './utils/logger.js';

dotenv.config();

class AniListAuthSetup {
  constructor() {
    this.logger = new Logger();
    this.tokenManager = new TokenManager();
    this.app = express();
    this.port = process.env.AUTH_PORT || 9877;
    this.setupRoutes();
  }

  setupRoutes() {
    this.app.get('/', (req, res) => {
      const authUrl = this.tokenManager.getAuthUrl();
      res.send(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>Configurar AniList OAuth</title>
          <style>
            body { font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; }
            .btn { display: inline-block; padding: 10px 20px; background: #02A9FF; color: white; text-decoration: none; border-radius: 5px; }
            .code { background: #f4f4f4; padding: 10px; border-radius: 5px; font-family: monospace; }
          </style>
        </head>
        <body>
          <h1>🔐 Configuración de Autenticación AniList</h1>
          <p>Para continuar, necesitas autorizar esta aplicación en AniList.</p>
          
          <h2>Pasos:</h2>
          <ol>
            <li>Haz clic en el botón de abajo para ir a AniList</li>
            <li>Autoriza la aplicación</li>
            <li>Serás redirigido de vuelta aquí automáticamente</li>
          </ol>
          
          <p><a href="${authUrl}" class="btn">🚀 Autorizar en AniList</a></p>
          
          <h3>ℹ️ Información de configuración</h3>
          <div class="code">
            <strong>Redirect URI:</strong> ${this.tokenManager.redirectUri}
          </div>
        </body>
        </html>
      `);
    });

    this.app.get('/auth/callback', async (req, res) => {
      const { code, error, state } = req.query;

      if (error) {
        this.logger.warn('Error de autorización recibido desde AniList:', error);
        res.send(`
          <h1>❌ Error de Autorización</h1>
          <p>La autorización fue rechazada o cancelada. Vuelve a intentarlo.</p>
          <a href="/">Volver a intentar</a>
        `);
        return;
      }

      if (!this.tokenManager.validateState(state)) {
        this.logger.error('State OAuth inválido o ausente - posible ataque CSRF');
        res.status(400).send(`
          <h1>❌ Error de Seguridad</h1>
          <p>La solicitud no es válida. Vuelve a iniciar el proceso de autorización.</p>
          <a href="/">Volver a intentar</a>
        `);
        return;
      }

      if (!code) {
        res.send(`
          <h1>❌ Código de Autorización No Recibido</h1>
          <a href="/">Volver a intentar</a>
        `);
        return;
      }

      try {
        // Intercambiar código por token
        await this.tokenManager.exchangeCodeForToken(code);
        
        // Verificar que el token funciona obteniendo info del usuario
        const anilistClient = new AniListClient(this.tokenManager);
        const userInfo = await anilistClient.getUserInfo();

        res.send(`
          <h1>✅ Autenticación Exitosa</h1>
          <p>¡Hola, <strong>${userInfo.name}</strong>!</p>
          <p>La aplicación está ahora configurada y lista para sincronizar tus lecturas entre Komga y AniList.</p>
          
          <h3>🚀 Siguiente paso:</h3>
          <p>Puedes cerrar este navegador y ejecutar:</p>
          <pre style="background: #f4f4f4; padding: 10px; border-radius: 5px;">npm start</pre>
          
          <p><em>Este servidor se cerrará automáticamente en 10 segundos...</em></p>
          
          <script>
            setTimeout(() => {
              window.close();
            }, 10000);
          </script>
        `);

        // Cerrar servidor después de un tiempo
        setTimeout(() => {
          this.logger.info('🎉 Autenticación completada exitosamente');
          process.exit(0);
        }, 12000);

      } catch (error) {
        this.logger.error('Error en proceso de autenticación:', error);
        res.send(`
          <h1>❌ Error Procesando Autenticación</h1>
          <p>Ocurrió un error al procesar la autorización. Revisa los logs para más detalles.</p>
          <a href="/">Volver a intentar</a>
        `);
      }
    });
  }

  async start() {
    // Verificar configuración
    if (!process.env.ANILIST_CLIENT_ID || !process.env.ANILIST_CLIENT_SECRET) {
      this.logger.error(`
❌ Configuración incompleta:

Para configurar AniList OAuth, necesitas:

1. Crear una aplicación en AniList:
   https://anilist.co/settings/developer

2. Configurar las siguientes variables de entorno en tu archivo .env:
   ANILIST_CLIENT_ID=tu_client_id
   ANILIST_CLIENT_SECRET=tu_client_secret
   ANILIST_REDIRECT_URI=http://localhost:3000/auth/callback

3. En AniList, configura la Redirect URI como:
   http://localhost:3000/auth/callback

4. Vuelve a ejecutar: npm run setup-auth
      `);
      process.exit(1);
    }

    // Verificar si ya hay un token válido
    const hasValidToken = await this.tokenManager.hasValidToken();
    if (hasValidToken) {
      this.logger.info('✅ Ya tienes un token válido configurado');
      
      try {
        const anilistClient = new AniListClient(this.tokenManager);
        const userInfo = await anilistClient.getUserInfo();
        this.logger.info(`👋 Conectado como: ${userInfo.name}`);
        
        console.log('\n🚀 Puedes ejecutar: npm start');
        process.exit(0);
      } catch (error) {
        this.logger.warn('Token existente inválido, configurando nuevo token...');
      }
    }

    this.app.listen(this.port, () => {
      this.logger.info(`
🔧 Servidor de configuración iniciado en http://localhost:${this.port}

📱 Abre tu navegador y ve a: http://localhost:${this.port}
      `);
    });
  }
}

// Manejar cierre de la aplicación
process.on('SIGINT', () => {
  console.log('\n👋 Configuración cancelada');
  process.exit(0);
});

// Iniciar configuración
const authSetup = new AniListAuthSetup();
authSetup.start();