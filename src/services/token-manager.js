import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import axios from 'axios';
import { Logger } from '../utils/logger.js';

export class TokenManager {
  constructor() {
    this.logger = new Logger();
    this.tokenFile = path.join(process.cwd(), 'data', 'anilist-token.json');
    this.clientId = process.env.ANILIST_CLIENT_ID;
    this.clientSecret = process.env.ANILIST_CLIENT_SECRET;
    this.redirectUri = process.env.ANILIST_REDIRECT_URI || 'http://localhost:9877/auth/callback';
    this._pendingState = null;

    // Crear directorio de datos si no existe
    this.ensureDataDirectory();
  }

  async ensureDataDirectory() {
    try {
      await fs.mkdir(path.dirname(this.tokenFile), { recursive: true });
    } catch (error) {
      // El directorio ya existe
    }
  }

  async hasValidToken() {
    try {
      const tokenData = await this.loadTokenData();
      if (!tokenData || !tokenData.access_token) {
        return false;
      }

      // Verificar si el token ha expirado
      if (tokenData.expires_at && Date.now() >= tokenData.expires_at) {
        this.logger.info('Token expirado, intentando renovar...');
        return await this.refreshToken();
      }

      return true;
    } catch (error) {
      this.logger.error('Error verificando token:', error.message);
      return false;
    }
  }

  async getValidToken() {
    const hasValid = await this.hasValidToken();
    if (!hasValid) {
      throw new Error('No hay token válido disponible');
    }

    const tokenData = await this.loadTokenData();
    return tokenData.access_token;
  }

  async loadTokenData() {
    try {
      const data = await fs.readFile(this.tokenFile, 'utf8');
      return JSON.parse(data);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null; // Archivo no existe
      }
      throw error;
    }
  }

  async saveTokenData(tokenData) {
    // Añadir timestamp de expiración si no existe
    if (tokenData.expires_in && !tokenData.expires_at) {
      tokenData.expires_at = Date.now() + (tokenData.expires_in * 1000);
    }

    await fs.writeFile(this.tokenFile, JSON.stringify(tokenData, null, 2), { mode: 0o600 });
    this.logger.info('Token guardado correctamente');
  }

  async exchangeCodeForToken(authCode) {
    if (!this.clientId || !this.clientSecret) {
      throw new Error('ANILIST_CLIENT_ID y ANILIST_CLIENT_SECRET deben estar configurados');
    }

    try {
      const response = await axios.post('https://anilist.co/api/v2/oauth/token', {
        grant_type: 'authorization_code',
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.redirectUri,
        code: authCode
      }, {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      });

      const tokenData = response.data;
      await this.saveTokenData(tokenData);
      
      this.logger.info('✅ Token de acceso obtenido y guardado');
      return tokenData;
    } catch (error) {
      this.logger.error('Error intercambiando código por token:', error.response?.data || error.message);
      throw error;
    }
  }

  async refreshToken() {
    const tokenData = await this.loadTokenData();
    if (!tokenData || !tokenData.refresh_token) {
      this.logger.error('No hay refresh token disponible');
      return false;
    }

    try {
      const response = await axios.post('https://anilist.co/api/v2/oauth/token', {
        grant_type: 'refresh_token',
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: tokenData.refresh_token
      }, {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      });

      const newTokenData = {
        ...tokenData,
        ...response.data
      };

      await this.saveTokenData(newTokenData);
      this.logger.info('✅ Token renovado correctamente');
      return true;
    } catch (error) {
      this.logger.error('Error renovando token:', error.response?.data || error.message);
      return false;
    }
  }

  getAuthUrl() {
    if (!this.clientId) {
      throw new Error('ANILIST_CLIENT_ID debe estar configurado');
    }

    this._pendingState = crypto.randomBytes(32).toString('hex');

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      state: this._pendingState
    });

    return `https://anilist.co/api/v2/oauth/authorize?${params.toString()}`;
  }

  validateState(state) {
    if (!this._pendingState || !state) {
      return false;
    }
    const valid = crypto.timingSafeEqual(
      Buffer.from(this._pendingState),
      Buffer.from(state)
    );
    this._pendingState = null;
    return valid;
  }

  async revokeToken() {
    try {
      // Eliminar archivo de token
      await fs.unlink(this.tokenFile);
      this.logger.info('Token revocado y eliminado');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.logger.error('Error eliminando token:', error.message);
      }
    }
  }
}