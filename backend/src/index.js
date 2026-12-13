import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config();
const { Pool } = pg;

const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

// Verificar conexión al arrancar
pool.query('SELECT NOW()')
  .then(() => console.log('✅ Conectado a la BD dedicada sts_gps_fleet (Neon)'))
  .catch((err) => console.error('❌ Error de conexión BD GPS:', err.message));

// GET /api/devices -> Lista todos los celulares y laptops con estado en vivo
app.get('/api/devices', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT *,
        CASE
          WHEN last_seen >= NOW() - INTERVAL '3 minutes' THEN 'ONLINE'
          ELSE 'OFFLINE'
        END AS live_status
      FROM corporate_devices
      ORDER BY device_type ASC, last_seen DESC NULLS LAST, id ASC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/devices -> Registrar un celular o laptop en corporate_devices
app.post('/api/devices', async (req, res) => {
  const {
    device_code,
    device_type = 'LAPTOP',
    brand_model,
    serial_or_imei = null,
    assigned_to = '',
    phone_number = null,
  } = req.body;

  if (!device_code?.trim() || !brand_model?.trim()) {
    return res.status(400).json({ error: 'El código interno y la marca/modelo son obligatorios.' });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO corporate_devices (device_code, device_type, brand_model, serial_or_imei, assigned_to, phone_number)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (device_code) DO UPDATE
       SET device_type = EXCLUDED.device_type,
           brand_model = EXCLUDED.brand_model,
           serial_or_imei = COALESCE(EXCLUDED.serial_or_imei, corporate_devices.serial_or_imei),
           assigned_to = EXCLUDED.assigned_to,
           phone_number = COALESCE(EXCLUDED.phone_number, corporate_devices.phone_number)
       RETURNING *`,
      [
        device_code.trim().toUpperCase(),
        device_type,
        brand_model.trim(),
        serial_or_imei?.trim() || null,
        assigned_to.trim(),
        phone_number?.trim() || null,
      ]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/devices/:id/history -> Últimos 50 puntos GPS de un celular o laptop
app.get('/api/devices/:id/history', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT latitude, longitude, accuracy, battery_level, recorded_at
       FROM device_location_history
       WHERE device_id = $1
       ORDER BY recorded_at DESC
       LIMIT 50`,
      [req.params.id]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/devices/:id -> Eliminar equipo
app.delete('/api/devices/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM corporate_devices WHERE id = $1', [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ping -> Telemetría en vivo desde laptops y celulares
app.post('/api/ping', async (req, res) => {
  const { device_code, latitude, longitude, accuracy = null, battery_level = null } = req.body;
  const cleanCode = device_code?.trim().toUpperCase();
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';

  if (!cleanCode || latitude === undefined || longitude === undefined) {
    return res.status(400).json({ error: 'Faltan device_code, latitude o longitude.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Actualizar última posición conocida (o crear registro base si aún no estaba dado de alta)
    const { rows } = await client.query(
      `INSERT INTO corporate_devices (device_code, device_type, brand_model, latitude, longitude, accuracy, battery_level, ip_address, last_seen)
       VALUES ($1, 'LAPTOP', $1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
       ON CONFLICT (device_code) DO UPDATE
       SET latitude = EXCLUDED.latitude,
           longitude = EXCLUDED.longitude,
           accuracy = EXCLUDED.accuracy,
           battery_level = COALESCE(EXCLUDED.battery_level, corporate_devices.battery_level),
           ip_address = EXCLUDED.ip_address,
           last_seen = CURRENT_TIMESTAMP
       RETURNING *`,
      [cleanCode, Number(latitude), Number(longitude), accuracy, battery_level, clientIp]
    );

    const device = rows[0];

    // 2. Guardar punto en el historial de ubicaciones
    await client.query(
      `INSERT INTO device_location_history (device_id, latitude, longitude, accuracy, battery_level)
       VALUES ($1, $2, $3, $4, $5)`,
      [device.id, Number(latitude), Number(longitude), accuracy, battery_level]
    );

    await client.query('COMMIT');
    res.json({ ok: true, device });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

const PORT = process.env.PORT || 4001;
app.listen(PORT, () => console.log(`🛰️ STS GPS Tracker corriendo en http://localhost:${PORT}`));