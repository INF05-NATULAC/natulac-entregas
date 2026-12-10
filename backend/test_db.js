const { Pool } = require('pg');
const pool = new Pool({ host: '192.168.10.246', user: 'user_etl', password: 'etl123.*', database: 'db_etl', port: 5432 });

pool.query('SELECT * FROM natulac_entregas.clientes LIMIT 1')
  .then(res => {
    console.log('Clientes:', Object.keys(res.rows[0] || {}));
    return pool.query('SELECT * FROM natulac_entregas.facturas_pendientes LIMIT 1');
  })
  .then(res => {
    console.log('Facturas:', Object.keys(res.rows[0] || {}));
  })
  .catch(console.error)
  .finally(() => pool.end());
