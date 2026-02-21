export class Logger {
  constructor(name = 'KomgaAniListSync') {
    this.name = name;
    this.logLevel = process.env.LOG_LEVEL || 'info';
    
    this.levels = {
      error: 0,
      warn: 1,
      info: 2,
      debug: 3
    };
  }

  shouldLog(level) {
    return this.levels[level] <= this.levels[this.logLevel];
  }

  formatMessage(level, message, ...args) {
    const timestamp = new Date().toISOString();
    const prefix = `[${timestamp}] [${level.toUpperCase()}] [${this.name}]`;
    
    if (args.length > 0) {
      return `${prefix} ${message}`;
    }
    return `${prefix} ${message}`;
  }

  error(message, ...args) {
    if (this.shouldLog('error')) {
      console.error(this.formatMessage('error', message), ...args);
    }
  }

  warn(message, ...args) {
    if (this.shouldLog('warn')) {
      console.warn(this.formatMessage('warn', message), ...args);
    }
  }

  info(message, ...args) {
    if (this.shouldLog('info')) {
      console.log(this.formatMessage('info', message), ...args);
    }
  }

  debug(message, ...args) {
    if (this.shouldLog('debug')) {
      console.log(this.formatMessage('debug', message), ...args);
    }
  }

  // Métodos de conveniencia con emojis para mejor visualización
  success(message, ...args) {
    this.info(`✅ ${message}`, ...args);
  }

  failure(message, ...args) {
    this.error(`❌ ${message}`, ...args);
  }

  progress(message, ...args) {
    this.info(`🔄 ${message}`, ...args);
  }

  config(message, ...args) {
    this.info(`⚙️ ${message}`, ...args);
  }

  network(message, ...args) {
    this.debug(`🌐 ${message}`, ...args);
  }

  // Logging estructurado para eventos importantes
  logBookRead(bookTitle, seriesTitle, chapter, anilistId) {
    this.info(`📖 Libro leído: "${bookTitle}" (${seriesTitle}) - Capítulo ${chapter} - AniList ID: ${anilistId}`);
  }

  logProgressUpdate(seriesTitle, oldProgress, newProgress, status) {
    this.success(`📈 Progreso actualizado: "${seriesTitle}" - ${oldProgress} → ${newProgress} (${status})`);
  }

  logError(operation, error, context = {}) {
    this.error(`❌ Error en ${operation}:`, error.message);
    if (Object.keys(context).length > 0) {
      this.debug('Contexto del error:', context);
    }
    if (process.env.LOG_LEVEL === 'debug' && error.stack) {
      this.debug('Stack trace:', error.stack);
    }
  }

  logConnectionStatus(service, status, details = '') {
    const statusEmoji = status === 'connected' ? '🟢' : status === 'connecting' ? '🟡' : '🔴';
    this.info(`${statusEmoji} ${service}: ${status} ${details}`);
  }

  // Logging para rate limiting y performance
  logRateLimit(service, delay) {
    this.debug(`⏳ Rate limiting ${service} - esperando ${delay}ms`);
  }

  logPerformance(operation, duration) {
    this.debug(`⚡ ${operation} completado en ${duration}ms`);
  }
}