import dotenv from 'dotenv';
import { KomgaCronSync } from './services/komga-cron-sync.js';
import { Logger } from './utils/logger.js';

dotenv.config();

class ManualSyncApp {
  constructor() {
    this.logger = new Logger('ManualSync');
    this.cronSync = new KomgaCronSync();
  }

  async run() {
    try {
      this.logger.info('🔄 Iniciando sincronización manual...');
      this.logger.info('');
      
      // Inicializar el servicio (sin programar el cron)
      await this.cronSync.start();
      
      // Ejecutar sincronización manual
      const startTime = Date.now();
      await this.cronSync.runManualSync();
      const duration = Math.round((Date.now() - startTime) / 1000);
      
      this.logger.info('');
      this.logger.success(`🎉 Sincronización manual completada en ${duration} segundos`);
      this.logger.info('');
      this.logger.info('💡 Para configurar sincronización automática, ejecuta: npm run start-cron');
      
    } catch (error) {
      this.logger.error('❌ Error en sincronización manual:', error.message);
      
      // Proporcionar ayuda específica según el tipo de error
      if (error.message.includes('token')) {
        this.logger.info('🔑 Para configurar autenticación con AniList: npm run setup-auth');
      } else if (error.message.includes('Komga')) {
        this.logger.info('🔧 Para probar la conexión con Komga: npm run test-connection');
      }
      
      process.exit(1);
    }
  }
}

// Manejar errores no capturados
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  process.exit(1);
});

// Ejecutar la sincronización manual
const app = new ManualSyncApp();
app.run();