import axios from 'axios';
import { Logger } from '../utils/logger.js';

export class AniListClient {
  constructor(tokenManager) {
    this.tokenManager = tokenManager;
    this.logger = new Logger();
    this.apiUrl = 'https://graphql.anilist.co';
    this.rateLimitDelay = parseInt(process.env.RATE_LIMIT_DELAY) || 1000; // 1 segundo entre peticiones
    this.lastRequestTime = 0;
  }

  async makeGraphQLRequest(query, variables = {}) {
    // Implementar rate limiting básico
    const now = Date.now();
    const timeSinceLastRequest = now - this.lastRequestTime;
    if (timeSinceLastRequest < this.rateLimitDelay) {
      await new Promise(resolve => setTimeout(resolve, this.rateLimitDelay - timeSinceLastRequest));
    }
    this.lastRequestTime = Date.now();

    const token = await this.tokenManager.getValidToken();
    if (!token) {
      throw new Error('No hay token válido de AniList disponible');
    }

    try {
      this.logger.debug('🌐 Enviando petición GraphQL:', {
        query: query.substring(0, 100) + '...',
        variables
      });

      const response = await axios.post(this.apiUrl, {
        query,
        variables
      }, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      });

      if (response.data.errors) {
        this.logger.error('❌ Errores en consulta GraphQL:', response.data.errors);
        throw new Error(`GraphQL errors: ${response.data.errors.map(e => e.message).join(', ')}`);
      }

      return response.data.data;
    } catch (error) {
      if (error.response?.status === 401) {
        this.logger.warn('⚠️ Token expirado, intentando renovar...');
        await this.tokenManager.refreshToken();
        // Reintentar la petición una vez con el nuevo token
        return this.makeGraphQLRequest(query, variables);
      }
      
      // Manejar errores de rate limiting (429)
      if (error.response?.status === 429) {
        this.logger.warn('⚠️ Rate limit de AniList alcanzado, esperando antes de reintentar...');
        // Calcular un tiempo de espera más largo (el doble del actual, con un máximo de 10 segundos)
        const retryDelay = Math.min(this.rateLimitDelay * 2, 10000);
        this.logger.info(`Esperando ${retryDelay/1000} segundos antes de reintentar...`);
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        // Actualizar el rate limit delay para futuras peticiones
        this.rateLimitDelay = retryDelay;
        // Reintentar la petición
        return this.makeGraphQLRequest(query, variables);
      }
      
      // Para errores 400, proporcionar más información
      if (error.response?.status === 400) {
        this.logger.error('❌ Error 400 en AniList:', {
          data: error.response.data,
          query: query.substring(0, 200) + '...'
        });
        
        // Intentar extraer el mensaje de error específico de GraphQL
        if (error.response.data?.errors && Array.isArray(error.response.data.errors)) {
          const graphqlErrors = error.response.data.errors.map(err => err.message).join(', ');
          this.logger.error(`📝 Errores específicos de GraphQL: ${graphqlErrors}`);
        }
      }
      
      throw error;
    }
  }

  async getMangaInfo(anilistId) {
    const query = `
      query GetManga($id: Int) {
        Media(id: $id, type: MANGA) {
          id
          title {
            romaji
            english
            native
          }
          chapters
          volumes
          status
          format
          description
          coverImage {
            large
            medium
          }
        }
      }
    `;

    try {
      const data = await this.makeGraphQLRequest(query, { id: anilistId });
      return data.Media;
    } catch (error) {
      this.logger.error(`Error obteniendo información del manga ${anilistId}:`, error.message);
      return null;
    }
  }

  async getUserProgress(anilistId) {
    try {
      // Primero obtener el ID del usuario autenticado
      const userInfo = await this.getUserInfo();
      
      const query = `
        query GetUserProgress($userId: Int, $mediaId: Int) {
          MediaList(userId: $userId, mediaId: $mediaId) {
            id
            status
            progress
            progressVolumes
            score
            startedAt {
              year
              month
              day
            }
            completedAt {
              year
              month
              day
            }
            updatedAt
          }
        }
      `;

      const data = await this.makeGraphQLRequest(query, { 
        userId: userInfo.id, 
        mediaId: anilistId 
      });
      
      if (data.MediaList) {
        this.logger.debug(`📊 Progreso encontrado para manga ${anilistId}:`, {
          id: data.MediaList.id,
          progress: data.MediaList.progress,
          status: data.MediaList.status,
          userId: userInfo.id
        });
        return data.MediaList;
      } else {
        this.logger.debug(`📭 Manga ${anilistId} no está en la lista del usuario ${userInfo.name} (ID: ${userInfo.id})`);
        return { 
          id: null, // Importante: null indica que no está en la lista
          progress: 0, 
          progressVolumes: 0, 
          status: 'PLANNING' 
        };
      }
    } catch (error) {
      this.logger.error(`❌ Error obteniendo progreso del usuario para manga ${anilistId}:`, error.message);
      
      // Si es un error de autenticación, ser más específico
      if (error.message.includes('401') || error.message.includes('unauthorized')) {
        this.logger.error('🔑 Error de autenticación: El token puede haber expirado');
        this.logger.error('💡 Ejecuta: npm run setup-auth');
      }
      
      return { 
        id: null,
        progress: 0, 
        progressVolumes: 0, 
        status: 'PLANNING' 
      };
    }
  }

  async updateProgress(anilistId, progress, status = null, score = null) {
    try {
      this.logger.debug(`🎯 Iniciando actualización de progreso para manga ${anilistId}: ${progress} capítulos`);

      // Primero verificar si el manga está en la lista del usuario
      let currentProgress = await this.getUserProgress(anilistId);
      
      // Verificar si la serie ya está marcada como completa
      if (currentProgress.status === 'COMPLETED') {
        this.logger.info(`⏭️ El manga ${anilistId} ya está marcado como COMPLETED. No se actualizará el progreso.`);
        return currentProgress; // Devolver el progreso actual sin modificar
      }
      
      // Si no está en la lista (getUserProgress devuelve datos por defecto), añadirlo primero
      if (!currentProgress.id) {
        this.logger.info(`📝 El manga ${anilistId} no está en la lista del usuario, añadiéndolo...`);
        
        try {
          // Determinar estado inicial apropiado basado en el progreso que vamos a establecer
          const initialStatus = progress > 0 ? 'CURRENT' : 'PLANNING';
          await this.addMangaToList(anilistId, initialStatus);
          this.logger.success(`✅ Manga añadido a la lista con estado: ${initialStatus}`);
          
          // Obtener el progreso actualizado después de añadirlo
          currentProgress = await this.getUserProgress(anilistId);
        } catch (addError) {
          this.logger.error(`❌ Error añadiendo manga a la lista:`, addError.message);
          throw addError;
        }
      }

      // Obtener información del manga para validaciones
      const mangaInfo = await this.getMangaInfo(anilistId);
      if (!mangaInfo) {
        throw new Error(`No se pudo obtener información del manga ${anilistId}`);
      }
      
      // Validar el progreso
      const validProgress = this.validateProgress(progress, mangaInfo);
      if (validProgress !== progress) {
        this.logger.warn(`⚠️ Progreso ajustado: ${progress} → ${validProgress} (límite: ${mangaInfo.chapters || 'sin límite'})`);
        progress = validProgress;
      }

      // Determinar el estado automáticamente si no se proporciona
      if (!status) {
        status = this.determineStatus(progress, mangaInfo, currentProgress);
        this.logger.info(`🎯 Estado determinado automáticamente: ${status}`);
        this.logger.debug(`   Lógica: Progreso=${progress}, Total=${mangaInfo.chapters || 'desconocido'}, Estado anterior=${currentProgress.status}`);
      }

      // Validar el progreso y estado antes de enviar
      const validation = this.validateProgressAndStatus(progress, status, mangaInfo, currentProgress);
      if (!validation.isValid) {
        throw new Error(`Validación fallida: ${validation.reason}`);
      }

      this.logger.info(`🔄 Actualizando: Progreso=${progress}, Estado=${status}, Manga="${mangaInfo.title.romaji}"`);

      const mutation = `
        mutation UpdateProgress($mediaId: Int, $status: MediaListStatus, $progress: Int, $score: Int) {
          SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, scoreRaw: $score) {
            id
            status
            progress
            progressVolumes
            score
            updatedAt
          }
        }
      `;

      const variables = {
        mediaId: anilistId,
        status,
        progress
      };

      if (score !== null && score > 0) {
        // Asegurar que el score es un entero como espera AniList
        variables.score = Math.floor(Number(score));
      }

      this.logger.debug('📤 Variables de la mutación:', variables);

      const data = await this.makeGraphQLRequest(mutation, variables);
      
      this.logger.success(`✅ Progreso actualizado en AniList`);
      this.logger.info(`   📚 Manga: ${mangaInfo.title.romaji}`);
      this.logger.info(`   📊 Progreso: ${data.SaveMediaListEntry.progress} capítulos`);
      this.logger.info(`   📈 Estado: ${data.SaveMediaListEntry.status}`);
      
      return data.SaveMediaListEntry;
      
    } catch (error) {
      this.logger.error(`❌ Error actualizando progreso en AniList para manga ${anilistId}:`, error.message);
      
      // Información adicional para debugging
      if (error.response?.status === 400) {
        this.logger.error('💡 Error 400 puede indicar:');
        this.logger.error('   • Estado inconsistente (ej: COMPLETED con progreso parcial)');
        this.logger.error('   • Progreso inválido (negativo o mayor al máximo)');
        this.logger.error('   • Parámetros de mutación incorrectos');
        this.logger.error('   • Permisos insuficientes para modificar la entrada');
      }
      
      throw error;
    }
  }

  validateProgressAndStatus(progress, status, mangaInfo, currentProgress) {
    // Validar progreso
    if (progress < 0) {
      return { isValid: false, reason: 'El progreso no puede ser negativo' };
    }

    if (mangaInfo.chapters && progress > mangaInfo.chapters) {
      return { isValid: false, reason: `El progreso (${progress}) no puede exceder el total de capítulos (${mangaInfo.chapters})` };
    }

    // Validar consistencia de estado
    if (status === 'COMPLETED') {
      if (mangaInfo.chapters && progress < mangaInfo.chapters) {
        return { 
          isValid: false, 
          reason: `Estado COMPLETED inconsistente: progreso ${progress} de ${mangaInfo.chapters} capítulos totales` 
        };
      }
    }

    if (status === 'PLANNING' && progress > 0) {
      return { 
        isValid: false, 
        reason: `Estado PLANNING inconsistente con progreso ${progress} (debería ser 0)` 
      };
    }

    return { isValid: true };
  }

  validateProgress(progress, mangaInfo) {
    // Asegurar que el progreso es un número positivo
    let validProgress = Math.max(0, Math.floor(progress));
    
    // Si el manga tiene un número total de capítulos definido, no excederlo
    if (mangaInfo.chapters && validProgress > mangaInfo.chapters) {
      this.logger.warn(`⚠️ Progreso ajustado: ${validProgress} → ${mangaInfo.chapters} (máximo de capítulos)`);
      validProgress = mangaInfo.chapters;
    }
    
    return validProgress;
  }

  determineStatus(progress, mangaInfo, currentProgress) {
    // Lógica mejorada para determinar el estado correcto
    
    if (progress === 0) {
      return 'PLANNING';
    }
    
    // Si el manga tiene un número total de capítulos definido
    if (mangaInfo.chapters) {
      if (progress >= mangaInfo.chapters) {
        return 'COMPLETED';
      } else if (progress > 0) {
        return 'CURRENT'; // CURRENT es el estado correcto para "leyendo" en AniList
      }
    }
    
    // Si no hay número total de capítulos definido, pero hay progreso
    if (progress > 0) {
      // Solo mantener COMPLETED si ya estaba completado Y el progreso no ha retrocedido
      if (currentProgress.status === 'COMPLETED' && progress >= currentProgress.progress) {
        return 'COMPLETED';
      }
      return 'CURRENT';
    }
    
    // Fallback al estado actual o PLANNING
    return currentProgress.status || 'PLANNING';
  }

  async searchManga(title) {
    const query = `
      query SearchManga($search: String) {
        Page(page: 1, perPage: 10) {
          media(search: $search, type: MANGA) {
            id
            title {
              romaji
              english
              native
            }
            coverImage {
              medium
            }
            status
            chapters
            volumes
            format
          }
        }
      }
    `;

    try {
      const data = await this.makeGraphQLRequest(query, { search: title });
      return data.Page.media;
    } catch (error) {
      this.logger.error(`Error buscando manga "${title}":`, error.message);
      return [];
    }
  }

  async getUserInfo() {
    const query = `
      query GetUser {
        Viewer {
          id
          name
          avatar {
            medium
          }
          mediaListOptions {
            scoreFormat
          }
        }
      }
    `;

    try {
      const data = await this.makeGraphQLRequest(query);
      return data.Viewer;
    } catch (error) {
      this.logger.error('Error obteniendo información del usuario:', error.message);
      return null;
    }
  }

  async addMangaToList(anilistId, status = 'PLANNING') {
    // Primero verificar que el manga existe
    const mangaInfo = await this.getMangaInfo(anilistId);
    if (!mangaInfo) {
      throw new Error(`El manga con ID ${anilistId} no existe en AniList`);
    }

    this.logger.info(`📝 Añadiendo "${mangaInfo.title.romaji}" a la lista con estado: ${status}`);

    const mutation = `
      mutation AddToList($mediaId: Int, $status: MediaListStatus) {
        SaveMediaListEntry(mediaId: $mediaId, status: $status) {
          id
          status
          progress
          progressVolumes
          media {
            id
            title {
              romaji
            }
          }
        }
      }
    `;

    try {
      const data = await this.makeGraphQLRequest(mutation, {
        mediaId: anilistId,
        status
      });
      
      this.logger.success(`✅ Manga añadido a la lista exitosamente`);
      this.logger.info(`   📚 Título: ${data.SaveMediaListEntry.media.title.romaji}`);
      this.logger.info(`   📊 Estado: ${data.SaveMediaListEntry.status}`);
      this.logger.info(`   🆔 Lista ID: ${data.SaveMediaListEntry.id}`);
      
      return data.SaveMediaListEntry;
    } catch (error) {
      this.logger.error(`❌ Error añadiendo manga ${anilistId} a la lista:`, error.message);
      
      // Proporcionar información específica sobre errores comunes
      if (error.response?.status === 400) {
        this.logger.error('💡 Posibles causas del error 400:');
        this.logger.error('   • El manga no se puede añadir (aún no publicado, cancelado, etc.)');
        this.logger.error('   • Estado inválido para este tipo de manga');
        this.logger.error('   • El manga ya está en la lista (aunque no debería pasar)');
      }
      
      throw error;
    }
  }
}