import cron from 'node-cron';
import axios from 'axios';
import fs from 'fs/promises';
import path from 'path';
import { AniListClient } from './anilist-client.js';
import { TokenManager } from './token-manager.js';
import { Logger } from '../utils/logger.js';

export class KomgaCronSync {
  constructor() {
    this.logger = new Logger('KomgaCronSync');
    this.tokenManager = new TokenManager();
    this.anilistClient = new AniListClient(this.tokenManager);
    
    // Configuración de Komga
    this.komgaBaseUrl = process.env.KOMGA_BASE_URL || 'https://komga.decafes.es';
    this.komgaUsername = process.env.KOMGA_USERNAME;
    this.komgaPassword = process.env.KOMGA_PASSWORD;
    
    // Configuración del cron (por defecto cada hora)
    this.cronSchedule = process.env.CRON_SCHEDULE || '0 * * * *'; // Cada hora
    
    // Archivo para guardar el estado del último libro procesado
    this.stateFile = path.join(process.cwd(), 'data', 'last-processed-book.json');
    
    // Límite de libros a procesar por ejecución (para evitar sobrecarga)
    this.booksLimit = parseInt(process.env.BOOKS_LIMIT) || 50;
    
    this.cronJob = null;
    this.isRunning = false;
  }

  /**
   * Inicia el servicio de sincronización por cron
   */
  async start() {
    try {
      // Verificar configuración
      await this.validateConfiguration();
      
      // Crear directorio de datos si no existe
      await this.ensureDataDirectory();
      
      // Programar el cron job
      this.cronJob = cron.schedule(this.cronSchedule, async () => {
        if (this.isRunning) {
          this.logger.warn('⚠️ Sincronización anterior aún en progreso, saltando esta ejecución');
          return;
        }
        
        try {
          this.isRunning = true;
          await this.syncRecentBooks();
        } catch (error) {
          this.logger.error('❌ Error en sincronización programada:', error.message);
        } finally {
          this.isRunning = false;
        }
      }, {
        scheduled: false // No iniciar automáticamente
      });
      
      this.logger.success(`✅ Servicio de cron configurado con horario: ${this.cronSchedule}`);
      this.logger.info('📅 Para iniciar la sincronización programada, llama a startSchedule()');
      
    } catch (error) {
      this.logger.error('❌ Error iniciando servicio de cron:', error.message);
      throw error;
    }
  }

  /**
   * Inicia la programación del cron
   */
  startSchedule() {
    if (this.cronJob) {
      this.cronJob.start();
      this.logger.success('🚀 Sincronización programada iniciada');
      this.logger.info(`⏰ Próxima ejecución programada según: ${this.cronSchedule}`);
    } else {
      throw new Error('El servicio de cron no ha sido inicializado');
    }
  }

  /**
   * Detiene la programación del cron
   */
  stopSchedule() {
    if (this.cronJob) {
      this.cronJob.stop();
      this.logger.info('⏹️ Sincronización programada detenida');
    }
  }

  /**
   * Ejecuta una sincronización manual inmediata
   */
  async runManualSync() {
    if (this.isRunning) {
      throw new Error('Ya hay una sincronización en progreso');
    }
    
    try {
      this.isRunning = true;
      this.logger.info('🔄 Iniciando sincronización manual...');
      await this.syncRecentBooks();
      this.logger.success('✅ Sincronización manual completada');
    } finally {
      this.isRunning = false;
    }
  }

  /**
   * Valida la configuración necesaria
   */
  async validateConfiguration() {
    if (!this.komgaUsername || !this.komgaPassword) {
      throw new Error('Credenciales de Komga no configuradas. Configura KOMGA_USERNAME y KOMGA_PASSWORD');
    }
    
    const hasValidToken = await this.tokenManager.hasValidToken();
    if (!hasValidToken) {
      throw new Error('No hay token válido de AniList. Ejecuta: npm run setup-auth');
    }
    
    this.logger.success('✅ Configuración validada correctamente');
  }

  /**
   * Asegura que el directorio de datos existe
   */
  async ensureDataDirectory() {
    const dataDir = path.dirname(this.stateFile);
    try {
      await fs.access(dataDir);
    } catch {
      await fs.mkdir(dataDir, { recursive: true });
      this.logger.info(`📁 Directorio de datos creado: ${dataDir}`);
    }
  }

  /**
   * Carga el estado del último libro procesado
   */
  async loadLastProcessedState() {
    try {
      const data = await fs.readFile(this.stateFile, 'utf8');
      const state = JSON.parse(data);
      this.logger.debug('📖 Estado cargado:', state);
      return state;
    } catch (error) {
      // Si no existe el archivo o hay error, empezar desde el principio
      this.logger.info('📝 No se encontró estado previo, empezando desde el principio');
      return {
        lastBookId: null,
        lastProcessedAt: null,
        totalProcessed: 0
      };
    }
  }

  /**
   * Guarda el estado del último libro procesado
   */
  async saveLastProcessedState(state) {
    try {
      await fs.writeFile(this.stateFile, JSON.stringify(state, null, 2));
      this.logger.debug('💾 Estado guardado:', state);
    } catch (error) {
      this.logger.error('❌ Error guardando estado:', error.message);
    }
  }

  /**
   * Obtiene los libros leídos recientemente desde Komga
   */
  async getRecentlyReadBooks(lastBookId = null) {
    try {
      this.logger.info('🔍 Consultando libros leídos recientemente desde Komga...');
      
      // Construir parámetros de consulta
      const params = {
        size: this.booksLimit,
        sort: 'readProgress.readDate,desc', // Ordenar por fecha de lectura descendente
        'read-status': 'READ' // Solo libros marcados como leídos
      };
      
      const response = await axios.get(`${this.komgaBaseUrl}/api/v1/books`, {
        params,
        auth: {
          username: this.komgaUsername,
          password: this.komgaPassword
        }
      });
      
      const books = response.data.content || [];
      this.logger.info(`📚 Encontrados ${books.length} libros leídos`);
      
      // Si tenemos un lastBookId, filtrar solo los libros más nuevos
      if (lastBookId) {
        const lastBookIndex = books.findIndex(book => book.id === lastBookId);
        if (lastBookIndex > 0) {
          const newBooks = books.slice(0, lastBookIndex);
          this.logger.info(`📖 ${newBooks.length} libros nuevos desde la última sincronización`);
          return newBooks;
        } else if (lastBookIndex === -1) {
          // El último libro procesado no está en la lista actual, procesar todos
          this.logger.info('📖 El último libro procesado no está en la lista actual, procesando todos los libros');
          return books;
        } else {
          // lastBookIndex === 0, no hay libros nuevos
          this.logger.info('✅ No hay libros nuevos para procesar');
          return [];
        }
      }
      
      return books;
      
    } catch (error) {
      this.logger.error('❌ Error obteniendo libros desde Komga:', error.message);
      throw error;
    }
  }

  /**
   * Procesa un libro individual para sincronización con AniList
   */
  async processBook(book) {
    try {
      this.logger.info(`📖 Procesando libro: "${book.metadata?.title || book.name}"`);
      
      // Obtener información de la serie
      const seriesInfo = await this.getSeriesInfo(book.seriesId);
      if (!seriesInfo) {
        this.logger.warn(`⚠️ No se pudo obtener información de la serie para el libro ${book.id}`);
        return false;
      }
      
      // Buscar URL de AniList en los metadatos de la serie
      const anilistUrl = this.findAniListUrl(seriesInfo.metadata?.links || []);
      if (!anilistUrl) {
        this.logger.warn(`⚠️ No se encontró URL de AniList para la serie: ${seriesInfo.metadata?.title || seriesInfo.name}`);
        return false;
      }
      
      // Extraer ID de AniList
      const anilistId = this.extractAniListId(anilistUrl);
      if (!anilistId) {
        this.logger.error(`❌ URL de AniList inválida: ${anilistUrl}`);
        return false;
      }
      
      this.logger.info(`🎯 ID de AniList identificado: ${anilistId}`);
      
      // Obtener información del manga desde AniList
      const mangaInfo = await this.anilistClient.getMangaInfo(anilistId);
      if (!mangaInfo) {
        this.logger.error(`❌ No se pudo obtener información de AniList para ID: ${anilistId}`);
        return false;
      }
      
      // Obtener progreso actual del usuario
      const currentProgress = await this.anilistClient.getUserProgress(anilistId);
      
      this.logger.debug(`📊 Progreso actual del usuario:`, {
        id: currentProgress.id,
        progress: currentProgress.progress,
        status: currentProgress.status,
        inList: !!currentProgress.id
      });
      
      // Determinar el número del capítulo
      const bookNumber = this.determineBookNumber(book);
      
      this.logger.debug(`📖 Número de capítulo determinado: ${bookNumber}`);
      
      // Actualizar solo si hay progreso real (evitar retrocesos)
      if (bookNumber > currentProgress.progress) {
        this.logger.info(`🔄 Actualizando progreso en AniList: ${currentProgress.progress} → ${bookNumber}`);
        
        await this.anilistClient.updateProgress(anilistId, bookNumber);
        
        this.logger.success(`🎉 Progreso actualizado: ${mangaInfo.title.romaji} - Capítulo ${bookNumber}`);
        return true;
      } else if (bookNumber < currentProgress.progress) {
        this.logger.warn(`⚠️ Evitando retroceso en progreso para: ${mangaInfo.title.romaji}`);
        this.logger.warn(`   📊 Progreso actual: ${currentProgress.progress} capítulos`);
        this.logger.warn(`   📖 Capítulo leído: ${bookNumber}`);
        this.logger.warn(`   🚫 No se actualizará AniList (evitando retroceso)`);
        return false;
      } else {
        this.logger.info(`✅ El progreso ya está actualizado para: ${mangaInfo.title.romaji} (${currentProgress.progress} capítulos)`);
        return false;
      }
      
    } catch (error) {
      this.logger.error(`❌ Error procesando libro ${book.id}:`, error.message);
      return false;
    }
  }

  /**
   * Sincroniza los libros leídos recientemente
   */
  async syncRecentBooks() {
    const startTime = Date.now();
    this.logger.info('🚀 Iniciando sincronización de libros recientes...');
    
    try {
      // Cargar estado previo
      const lastState = await this.loadLastProcessedState();
      
      // Obtener libros recientes
      const books = await this.getRecentlyReadBooks(lastState.lastBookId);
      
      if (books.length === 0) {
        this.logger.info('✅ No hay libros nuevos para procesar');
        return;
      }
      
      let processedCount = 0;
      let updatedCount = 0;
      
      // Procesar libros en orden (del más reciente al más antiguo)
      for (const book of books) {
        const wasUpdated = await this.processBook(book);
        processedCount++;
        if (wasUpdated) updatedCount++;
        
        // Pequeña pausa entre libros para evitar rate limiting
        await this.delay(500);
      }
      
      // Actualizar estado con el libro más reciente procesado
      if (books.length > 0) {
        const newState = {
          lastBookId: books[0].id, // El primer libro es el más reciente
          lastProcessedAt: new Date().toISOString(),
          totalProcessed: lastState.totalProcessed + processedCount
        };
        
        await this.saveLastProcessedState(newState);
      }
      
      const duration = Math.round((Date.now() - startTime) / 1000);
      this.logger.success(`✅ Sincronización completada en ${duration}s`);
      this.logger.info(`📊 Libros procesados: ${processedCount}, Actualizados en AniList: ${updatedCount}`);
      
    } catch (error) {
      this.logger.error('❌ Error en sincronización:', error.message);
      throw error;
    }
  }

  /**
   * Obtiene información de una serie desde Komga
   */
  async getSeriesInfo(seriesId) {
    try {
      const response = await axios.get(`${this.komgaBaseUrl}/api/v1/series/${seriesId}`, {
        auth: {
          username: this.komgaUsername,
          password: this.komgaPassword
        }
      });
      return response.data;
    } catch (error) {
      this.logger.error(`❌ Error obteniendo información de la serie ${seriesId}:`, error.message);
      return null;
    }
  }

  /**
   * Busca URL de AniList en los enlaces de metadatos
   */
  findAniListUrl(links) {
    const anilistLink = links.find(link => 
      link.label?.toLowerCase() === 'anilist' || 
      link.url?.includes('anilist.co')
    );
    return anilistLink?.url || null;
  }

  /**
   * Extrae el ID de AniList de una URL
   */
  extractAniListId(url) {
    const match = url.match(/anilist\.co\/manga\/(\d+)/);
    return match ? parseInt(match[1]) : null;
  }

  /**
   * Determina el número del libro/capítulo
   */
  determineBookNumber(bookInfo) {
    // Intentar obtener el número del libro de diferentes fuentes
    
    // 1. Desde metadatos (más confiable)
    if (bookInfo.metadata?.number) {
      return parseInt(bookInfo.metadata.number);
    }
    
    // 2. Desde el campo number directo
    if (bookInfo.number) {
      return parseInt(bookInfo.number);
    }
    
    // 3. Desde el nombre del archivo (como fallback)
    const name = bookInfo.name || bookInfo.metadata?.title || '';
    const numberMatch = name.match(/(?:cap(?:ítulo)?|ch(?:apter)?|vol(?:umen)?|#)\s*(\d+)/i);
    if (numberMatch) {
      return parseInt(numberMatch[1]);
    }
    
    // 4. Buscar cualquier número en el nombre
    const anyNumberMatch = name.match(/(\d+)/);
    if (anyNumberMatch) {
      return parseInt(anyNumberMatch[1]);
    }
    
    // 5. Fallback a 1
    this.logger.warn(`⚠️ No se pudo determinar el número del libro para: ${name}, usando 1 como fallback`);
    return 1;
  }

  /**
   * Pausa la ejecución por el tiempo especificado
   */
  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Destruye el servicio y limpia recursos
   */
  destroy() {
    if (this.cronJob) {
      this.cronJob.destroy();
      this.cronJob = null;
    }
    this.logger.info('🧹 Servicio de cron destruido');
  }
}