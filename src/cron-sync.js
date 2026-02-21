import dotenv from 'dotenv';
import { KomgaCronSync } from './services/komga-cron-sync.js';
import { Logger } from './utils/logger.js';

dotenv.config();

class CronSyncApp {
  constructor() {
    this.logger = new Logger('CronSyncApp');
    this.cronSync = new KomgaCronSync();
    this.isShuttingDown = false;
  }

  async start() {
    try {
      this.logger.info('🚀 Iniciando aplicación de sincronización por cron...');
      
      // Inicializar el servicio de cron
      await this.cronSync.start();
      
      // Ejecutar una sincronización inicial
      this.logger.info('🔄 Ejecutando sincronización inicial...');
      await this.cronSync.runManualSync();
      
      // Iniciar la programación automática
      this.cronSync.startSchedule();
      
      this.logger.success('✅ Aplicación iniciada exitosamente');
      this.logger.info('');
      this.logger.info('📅 La sincronización se ejecutará automáticamente según el horario configurado');
      this.logger.info('⏰ Horario actual:', process.env.CRON_SCHEDULE || '0 * * * *');
      this.logger.info('⏹️  Presiona Ctrl+C para detener');
      this.logger.info('');
      
      // Mantener la aplicación corriendo
      this.keepAlive();
      
    } catch (error) {
      this.logger.error('❌ Error iniciando la aplicación:', error.message);
      this.logger.info('💡 Para diagnosticar problemas, ejecuta: npm run test-connection');
      process.exit(1);
    }
  }

  keepAlive() {
    // Mantener la aplicación corriendo y mostrar estadísticas periódicamente
    const statsInterval = setInterval(() => {
      if (this.isShuttingDown) {
        clearInterval(statsInterval);
        return;
      }
      
      this.showStatus();
    }, 30 * 60 * 1000); // Cada 30 minutos
  }

  showStatus() {
    const now = new Date();
    this.logger.info('');
    this.logger.info('📊 === ESTADO DEL SERVICIO ===');
    this.logger.info(`⏰ Hora actual: ${now.toLocaleString()}`);
    this.logger.info(`🔄 Sincronización automática: ${this.cronSync.cronJob?.running ? 'ACTIVA' : 'INACTIVA'}`);
    this.logger.info(`📅 Horario configurado: ${this.cronSync.cronSchedule}`);
    this.logger.info(`🏃 Sincronización en progreso: ${this.cronSync.isRunning ? 'SÍ' : 'NO'}`);
    this.logger.info('============================');
    this.logger.info('');
  }

  async stop() {
    this.isShuttingDown = true;
    this.logger.info('\n🛑 Cerrando aplicación...');
    
    try {
      // Detener la programación del cron
      this.cronSync.stopSchedule();
      
      // Esperar a que termine cualquier sincronización en progreso
      if (this.cronSync.isRunning) {
        this.logger.info('⏳ Esperando a que termine la sincronización en progreso...');
        while (this.cronSync.isRunning) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      
      // Destruir el servicio
      this.cronSync.destroy();
      
      this.logger.success('✅ Aplicación cerrada correctamente');
    } catch (error) {
      this.logger.error('❌ Error cerrando la aplicación:', error.message);
    }
  }
}

// Manejar cierre de la aplicación
let app;

process.on('SIGINT', async () => {
  if (app) {
    await app.stop();
  }
  process.exit(0);
});

process.on('SIGTERM', async () => {
  if (app) {
    await app.stop();
  }
  process.exit(0);
});

// Manejar errores no capturados
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  process.exit(1);
});

// Iniciar la aplicación
app = new CronSyncApp();
app.start();