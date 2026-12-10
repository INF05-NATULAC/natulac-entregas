const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
// Add text/plain parser to support fetch requests from the frontend
app.use(express.text());

// Configuración del Pool con límites de concurrencia para Docker
const pool = new Pool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT || 5434,
    max: 20, // Máximo de conexiones simultáneas
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
});

pool.on('connect', async (client) => {
    try {
        const schema = process.env.DB_SCHEMA || 'natulac_entregas';
        await client.query(`SET search_path TO ${schema}, public`);
        console.log(`🌍 [DB] Conexión establecida y esquema configurado: ${schema}`);
    } catch (err) {
        console.error('❌ [DB] Error al establecer search_path:', err.message);
    }
});

pool.on('error', (err) => {
    console.error('❌ [DB] Error inesperado en el pool de conexiones:', err.message);
});

// ─── Constante del esquema para queries ───
const S = 'natulac_entregas';

// --- 1. Endpoint de Verificación (Healthcheck) ---
app.get('/test-db', async (req, res) => {
    try {
        const result = await pool.query('SELECT NOW() as fecha, current_schema() as esquema');
        res.json({
            status: '✅ Conectado con éxito',
            server_time: result.rows[0].fecha,
            schema: result.rows[0].esquema,
            db: process.env.DB_NAME
        });
    } catch (err) {
        console.error('Error en healthcheck:', err.message);
        res.status(500).json({ status: '❌ Error de conexión', error: err.message });
    }
});

// --- 2. Manejador Unificado ---
app.all('/', async (req, res) => {
    // Parse JSON manually if it came as text/plain
    let bodyData = req.body || {};
    if (typeof bodyData === 'string' && bodyData.trim().startsWith('{')) {
        try { bodyData = JSON.parse(bodyData); } catch(e) {}
    }

    const action = req.query.action || bodyData.action;

    if (!action) {
        return res.status(400).json({ ok: false, error: 'No se especificó ninguna acción.' });
    }

    console.log(`📥 Acción recibida: ${action}`);

    try {
        switch (action) {
            // ═══════════════════════════════════════
            //  LOGIN
            // ═══════════════════════════════════════
            case 'login': {
                const cedula = req.query.cedula || bodyData.cedula;
                const clave = req.query.clave || bodyData.clave;
                
                if (!cedula || !clave) {
                    return res.json({ ok: false, mensaje: 'Cédula y clave requeridas' });
                }

                const userResult = await pool.query(
                    `SELECT * FROM ${S}.usuarios WHERE cedula = $1 AND clave = $2 AND activo = true`,
                    [cedula, clave]
                );

                if (userResult.rows.length > 0) {
                    const u = userResult.rows[0];
                    console.log(`✅ Login exitoso: ${cedula}`);
                    res.json({ ok: true, nombre: u.nombre, rol: u.rol });
                } else {
                    console.warn(`⚠️ Intento de login fallido: ${cedula}`);
                    res.json({ ok: false, mensaje: 'Credenciales inválidas en Natulac' });
                }
                break;
            }

            // ═══════════════════════════════════════
            //  CLIENTES
            //  Tabla: natulac_entregas.clientes
            //  Columnas: rifcliente (PK), nomcliente
            // ═══════════════════════════════════════
            case 'getClientes': {
                const clientesResult = await pool.query(
                    `SELECT "RifCliente" AS rifcliente, "NomCliente" AS nomcliente FROM ${S}." clientes" ORDER BY "NomCliente" ASC`
                );
                const clientesMapped = clientesResult.rows.map(c => ({
                    id: c.rifcliente,
                    nombre: c.nomcliente,
                    rif: c.rifcliente
                }));
                console.log(`📋 Clientes encontrados: ${clientesMapped.length}`);
                res.json({ ok: true, data: clientesMapped, total: clientesMapped.length });
                break;
            }

            case 'saveCliente': {
                return res.json({ ok: false, mensaje: 'Acción no permitida: la tabla de clientes es ahora una vista de solo lectura gestionada desde el ERP.' });
            }

            case 'deleteCliente': {
                return res.json({ ok: false, mensaje: 'Acción no permitida: la tabla de clientes es ahora una vista de solo lectura gestionada desde el ERP.' });
            }

            // ═══════════════════════════════════════
            //  FACTURAS PENDIENTES
            //  Tabla: natulac_entregas.facturas_pendientes
            //  Columnas: nfactura (PK), rifcliente, fechafact, registrada
            // ═══════════════════════════════════════
            case 'getFacturasPendientes': {
                let clienteId = req.query.clienteId || bodyData.clienteId;
                let sucursalId = req.query.sucursalId || bodyData.sucursalId;
                
                if (clienteId === 'null' || clienteId === 'undefined' || !clienteId) clienteId = null;
                if (sucursalId === 'null' || sucursalId === 'undefined' || !sucursalId) sucursalId = null;
                
                if (!clienteId && !sucursalId) return res.json({ ok: true, data: [] });
                try {
                    let queryStr = '';
                    let params = [];
                    if (sucursalId) {
                        queryStr = `SELECT "NFactura" AS nfactura FROM ${S}.facturas_pendientes WHERE "CodCli" = $1`;
                        params = [sucursalId];
                    } else {
                        queryStr = `SELECT "NFactura" AS nfactura FROM ${S}.facturas_pendientes WHERE "RifCliente" = $1`;
                        params = [clienteId];
                    }
                    const result = await pool.query(queryStr, params);
                    console.log(`📄 Facturas pendientes (sucursal: ${sucursalId || 'no'}): ${result.rows.length}`);
                    res.json({ ok: true, data: result.rows.map(r => r.nfactura) });
                } catch (err) {
                    // 42P01 = tabla no existe aún
                    if (err.code === '42P01') { 
                        console.warn('⚠️ Tabla facturas_pendientes no existe todavía');
                        res.json({ ok: true, data: [] });
                    } else {
                        throw err;
                    }
                }
                break;
            }

            // ═══════════════════════════════════════
            //  SUCURSALES
            // ═══════════════════════════════════════
            case 'getSucursales': {
                const clienteId = req.query.clienteId || bodyData.clienteId;
                if (!clienteId) return res.json({ ok: true, data: [] });
                try {
                    // 1. Verificar si en facturas_pendientes hay algún CodCli con guión para este RIF
                    const checkResult = await pool.query(
                        `SELECT COUNT(*) AS cnt FROM ${S}.facturas_pendientes WHERE "RifCliente" = $1 AND "CodCli" LIKE '%-_%'`,
                        [clienteId]
                    );
                    const hasBranches = parseInt(checkResult.rows[0].cnt) > 0;

                    if (!hasBranches) {
                        // No hay facturas de sucursales, no mostrar dropdown
                        return res.json({ ok: true, data: [] });
                    }

                    // 2. Traer las sucursales/sedes desde clientes_sucursal
                    const result = await pool.query(
                        `SELECT "CodCli" AS codcli, "NomCliente" AS nomcliente FROM ${S}.clientes_sucursal WHERE "RifCliente" = $1 ORDER BY "NomCliente" ASC`,
                        [clienteId]
                    );
                    res.json({ ok: true, data: result.rows });
                } catch (err) {
                    console.warn('⚠️ No se pudo consultar sucursales:', err.message);
                    res.json({ ok: true, data: [] });
                }
                break;
            }

            // ═══════════════════════════════════════
            //  NOVEDADES
            // ═══════════════════════════════════════
            case 'getNovedades': {
                try {
                    const result = await pool.query(
                        `SELECT id_novedad AS id, nombre FROM ${S}.novedades WHERE activo = true ORDER BY nombre ASC`
                    );
                    res.json({ ok: true, data: result.rows });
                } catch (err) {
                    console.warn('⚠️ No se pudo consultar la tabla novedades, usando fallback local:', err.message);
                    const defaultNovedades = [
                        { id: 1, nombre: 'Conforme' },
                        { id: 2, nombre: 'Devolucion' }
                    ];
                    res.json({ ok: true, data: defaultNovedades, warning: 'Usando fallback de novedades' });
                }
                break;
            }

            // ═══════════════════════════════════════
            //  NOVEDADES TIEMPO
            // ═══════════════════════════════════════
            case 'getNovedadesTiempo': {
                try {
                    const result = await pool.query(
                        `SELECT id_novedad_tiempo AS id, nombre FROM ${S}.novedad_tiempo WHERE activo = true ORDER BY nombre ASC`
                    );
                    res.json({ ok: true, data: result.rows });
                } catch (err) {
                    console.warn('⚠️ No se pudo consultar la tabla novedad_tiempo, usando fallback local:', err.message);
                    const defaultNovedadesTiempo = [
                        { id: 1, nombre: 'Retraso en Despacho' },
                        { id: 2, nombre: 'Tráfico / Cola' },
                        { id: 3, nombre: 'Problema en Ruta' },
                        { id: 4, nombre: 'Otro Motivo' }
                    ];
                    res.json({ ok: true, data: defaultNovedadesTiempo, warning: 'Usando fallback de novedad_tiempo' });
                }
                break;
            }

            // ═══════════════════════════════════════
            //  DESPACHOS
            //  Tabla: natulac_entregas.despachos
            //  Columnas: id_despacho, fecha_hora, cedula_user, nombre_user,
            //            cliente_id, cliente_nombre, facturas, ubicacion, status
            // ═══════════════════════════════════════
            case 'saveDespacho': {
                const data = bodyData.data || {};
                const { transportistaCedula, transportistaNombre, clienteId, clienteNombre, sucursal, facturas, lat, lng, rif, novedades, novedadTiempo } = data;
                
                const ubicacion = (lat && lng) ? `${lat}, ${lng}` : '';
                const facturasArray = typeof facturas === 'string' 
                    ? facturas.split(' | ').map(f => f.trim()).filter(Boolean) 
                    : (Array.isArray(facturas) ? facturas : []);

                // 1. Guardar el despacho (facturas_pendientes ahora es una vista que se actualiza desde el origen)
                const facturasData = facturasArray.join(' | ');
                const clienteIdentifier = rif || clienteId || '';

                const dbClient = await pool.connect();
                try {
                    await dbClient.query('BEGIN');
                    
                    await dbClient.query(
                        `INSERT INTO ${S}.despachos (cedula_user, nombre_user, cliente_id, cliente_nombre, sucursal, facturas, ubicacion, status, novedades, novedad_tiempo)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
                        [
                            transportistaCedula || '', 
                            transportistaNombre || '', 
                            clienteIdentifier, 
                            clienteNombre || '', 
                            sucursal || '',
                            facturasData || '', 
                            ubicacion,
                            'Entregado',
                            novedades || '',
                            novedadTiempo || ''
                        ]
                    );
                    
                    await dbClient.query('COMMIT');
                    console.log(`✅ Despacho guardado: ${clienteIdentifier} - ${facturasData}`);
                } catch (e) {
                    await dbClient.query('ROLLBACK');
                    throw e;
                } finally {
                    dbClient.release();
                }

                res.json({ ok: true, mensaje: 'Despacho guardado en PostgreSQL' });
                break;
            }

            case 'getRegistros': {
                const cedula = req.query.cedula || bodyData.cedula;
                const rol = req.query.rol || bodyData.rol;
                const isAdmin = (rol || '').toLowerCase() === 'admin';
                
                let query = `SELECT *, to_char(COALESCE(fecha_hora, current_timestamp), 'YYYY-MM-DD"T"HH24:MI:SS') as fecha_local FROM ${S}.despachos`;
                let params = [];
                
                if (!isAdmin && cedula) {
                    query += ' WHERE cedula_user = $1';
                    params.push(cedula);
                }
                query += ' ORDER BY id_despacho ASC';
                
                const registrosResult = await pool.query(query, params);
                
                const out = registrosResult.rows.map(r => {
                    let lat = '', lng = '';
                    if (r.ubicacion) {
                        const partes = r.ubicacion.split(',');
                        lat = partes[0] ? partes[0].trim() : '';
                        lng = partes[1] ? partes[1].trim() : '';
                    }
                    return {
                        id: r.id_despacho ? r.id_despacho.toString() : '',
                        fecha: r.fecha_local || r.fecha_hora || '',
                        transportistaCedula: r.cedula_user || '',
                        transportistaNombre: r.nombre_user || '',
                        clienteId: r.cliente_id || '',
                        clienteNombre: r.cliente_nombre || '',
                        sucursal: r.sucursal || '',
                        facturas: r.facturas || '',
                        novedades: r.novedades || '',
                        novedadTiempo: r.novedad_tiempo || '',
                        lat: lat,
                        lng: lng,
                        status: r.status || ''
                    };
                });
                
                res.json({ ok: true, data: out, total: out.length });
                break;
            }

            // ═══════════════════════════════════════
            //  USUARIOS
            //  Tabla: natulac_entregas.usuarios
            // ═══════════════════════════════════════
            case 'getUsuarios': {
                const usuariosResult = await pool.query(`SELECT cedula, rol, nombre FROM ${S}.usuarios WHERE activo = true`);
                res.json({ ok: true, data: usuariosResult.rows });
                break;
            }

            case 'saveUsuario': {
                const data = bodyData.data || {};
                const { cedula, clave, rol, nombre } = data;
                if (!cedula || !clave || !nombre) {
                    return res.json({ ok: false, mensaje: 'Nombre, cédula y clave son requeridos.' });
                }
                
                const checkResult = await pool.query(
                    `SELECT cedula FROM ${S}.usuarios WHERE cedula = $1 AND activo = true`, [cedula]
                );
                if (checkResult.rows.length > 0) {
                    return res.json({ ok: false, mensaje: `La cédula "${cedula}" ya está registrada.` });
                }
                
                await pool.query(
                    `INSERT INTO ${S}.usuarios (cedula, clave, rol, nombre) VALUES ($1, $2, $3, $4)`,
                    [cedula, clave, rol || 'User', nombre]
                );
                res.json({ ok: true, mensaje: 'Usuario guardado correctamente.' });
                break;
            }

            case 'deleteUsuario': {
                const data = bodyData.data || {};
                const cedula = data.cedula;
                if (!cedula) return res.json({ ok: false, mensaje: 'Cédula requerida.' });
                
                await pool.query(`UPDATE ${S}.usuarios SET activo = false WHERE cedula = $1`, [cedula]);
                res.json({ ok: true, mensaje: 'Usuario desactivado.' });
                break;
            }

            default:
                res.status(404).json({ ok: false, error: `Acción '${action}' no implementada en Node.js.` });
        }
    } catch (err) {
        console.error(`❌ Error en acción [${action}]:`, err.message);
        console.error(err.stack);
        res.status(500).json({ ok: false, error: 'Error interno del servidor', detalle: err.message });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 API activa en puerto ${PORT}`);
});