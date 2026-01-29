const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();
const PORT = 5000;
const SECRET_KEY = 'super_secret_key_change_in_prod';
const DB_PATH = path.join(__dirname, 'database.sqlite');

// Middleware
app.use(cors());
app.use(express.json());

// Database Connection
const db = new sqlite3.Database(DB_PATH, (err) => {
    if (err) {
        console.error('Error opening database:', err.message);
    } else {
        console.log('Connected to SQLite database.');
        initializeDatabase();
    }
});

// Promisify DB Helpers
const dbRun = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
};

const dbGet = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
};

const dbAll = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
};

// --- Initialization ---

async function initializeDatabase() {
    try {
        // Tables
        await dbRun(`CREATE TABLE IF NOT EXISTS roles (
            id TEXT PRIMARY KEY,
            name TEXT,
            permissions TEXT,
            is_system INTEGER
        )`);

        await dbRun(`CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            name TEXT,
            email TEXT UNIQUE,
            password TEXT,
            role TEXT,
            tenant_id TEXT,
            managed_location_ids TEXT,
            permissions TEXT
        )`);

        await dbRun(`CREATE TABLE IF NOT EXISTS locations (
            id TEXT PRIMARY KEY,
            name TEXT,
            tenant_id TEXT,
            type TEXT,
            address TEXT
        )`);

        await dbRun(`CREATE TABLE IF NOT EXISTS products (
            id TEXT PRIMARY KEY,
            name TEXT,
            sku TEXT,
            category TEXT,
            price REAL,
            cost REAL,
            stock TEXT, 
            tenant_id TEXT,
            minStockLevel INTEGER,
            taxRate REAL,
            supplier TEXT,
            expiryDate TEXT,
            lastSaleDate TEXT
        )`);

        await dbRun(`CREATE TABLE IF NOT EXISTS customers (
            id TEXT PRIMARY KEY,
            name TEXT,
            phone TEXT,
            email TEXT,
            gstNumber TEXT,
            address TEXT,
            loyaltyPoints INTEGER DEFAULT 0,
            totalPurchases REAL DEFAULT 0
        )`);

        await dbRun(`CREATE TABLE IF NOT EXISTS suppliers (
            id TEXT PRIMARY KEY,
            name TEXT,
            contactPerson TEXT,
            phone TEXT,
            email TEXT,
            address TEXT,
            category TEXT,
            rating REAL,
            paymentTerms TEXT,
            lastSupplyDate TEXT
        )`);

        await dbRun(`CREATE TABLE IF NOT EXISTS sales (
            id TEXT PRIMARY KEY,
            date TEXT,
            items TEXT,
            totalAmount REAL,
            totalTax REAL,
            subtotal REAL,
            customerId TEXT,
            customerName TEXT,
            locationId TEXT,
            paymentMethod TEXT,
            transactionId TEXT
        )`);

        await dbRun(`CREATE TABLE IF NOT EXISTS transfers (
            id TEXT PRIMARY KEY,
            productId TEXT,
            fromLocationId TEXT,
            toLocationId TEXT,
            quantity INTEGER,
            date TEXT,
            timestamp INTEGER,
            status TEXT,
            reason TEXT,
            notes TEXT
        )`);

        await dbRun(`CREATE TABLE IF NOT EXISTS tax_tiers (
            id TEXT PRIMARY KEY,
            name TEXT,
            categoryType TEXT,
            rate REAL,
            cgst REAL,
            sgst REAL
        )`);

        // Check if seeded
        const userCount = await dbGet("SELECT count(*) as count FROM users");
        if (userCount.count === 0) {
            console.log("Seeding database...");
            await seedDatabase();
        } else {
            console.log("Database already seeded.");
        }

    } catch (err) {
        console.error("Initialization Error:", err);
    }
}

async function seedDatabase() {
    try {
        const passwordHash = await bcrypt.hash('password123', 10);

        // Users
        await dbRun("INSERT INTO users (id, name, email, password, role, tenant_id, managed_location_ids, permissions) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ['u-admin', 'Super Admin', 'admin@hanuman.com', passwordHash, 'SUPER_ADMIN', null, '[]', '[]']);
        await dbRun("INSERT INTO users (id, name, email, password, role, tenant_id, managed_location_ids, permissions) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ['u-owner-1', 'Rajesh (Owner)', 'rajesh@tenant1.com', passwordHash, 'WAREHOUSE_OWNER', 'tenant-1', '[]', '[]']);

        // Locations
        await dbRun("INSERT INTO locations (id, name, address, type, tenant_id) VALUES (?, ?, ?, ?, ?)", ['loc-1', 'Main Warehouse', 'New Delhi', 'WAREHOUSE', 'tenant-1']);
        await dbRun("INSERT INTO locations (id, name, address, type, tenant_id) VALUES (?, ?, ?, ?, ?)", ['loc-2', 'City Center Store', 'Mumbai', 'STORE', 'tenant-1']);

        // Roles
        await dbRun("INSERT INTO roles (id, name, permissions, is_system) VALUES (?, ?, ?, ?)", ['role-super-admin', 'Super Admin', '["all"]', 1]);
        await dbRun("INSERT INTO roles (id, name, permissions, is_system) VALUES (?, ?, ?, ?)", ['role-staff', 'Staff', '["sales"]', 1]);

        console.log("Seed complete.");
    } catch (e) {
        console.error("Seed Error:", e);
    }
}

// --- Middleware ---

const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.sendStatus(401);

    jwt.verify(token, SECRET_KEY, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

// --- Auth Routes ---

app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const user = await dbGet("SELECT * FROM users WHERE email = ?", [email]);
        if (!user) return res.status(401).json({ error: "Invalid credentials" });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(401).json({ error: "Invalid credentials" });

        const token = jwt.sign({ id: user.id, role: user.role, tenantId: user.tenant_id }, SECRET_KEY, { expiresIn: '1h' });

        const userData = { ...user };
        delete userData.password;
        userData.managedLocationIds = JSON.parse(user.managed_location_ids || '[]');
        userData.permissions = JSON.parse(user.permissions || '[]');

        res.json({ token, user: userData });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Data Routes ---

app.get('/api/products', authenticateToken, async (req, res) => {
    try {
        let sql = "SELECT * FROM products";
        let params = [];
        if (req.user.role === 'WAREHOUSE_OWNER' || req.user.role === 'WAREHOUSE_MANAGER') {
            sql += " WHERE tenant_id = ?";
            params.push(req.user.tenantId);
        }
        const rows = await dbAll(sql, params);
        const products = rows.map(r => ({
            ...r,
            stock: JSON.parse(r.stock || '{}')
        }));
        res.json(products);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/products', authenticateToken, async (req, res) => {
    try {
        const p = req.body;
        await dbRun(`INSERT INTO products (id, name, sku, category, price, cost, stock, tenant_id, minStockLevel, taxRate, supplier, expiryDate, lastSaleDate) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [p.id || `prod-${Date.now()}`, p.name, p.sku, p.category, p.price, p.cost, JSON.stringify(p.stock), p.tenant_id, p.minStockLevel, p.taxRate, p.supplier, p.expiryDate, p.lastSaleDate]);
        res.status(201).json(p);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/products/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        const p = req.body;
        // Simplified update - production should use dynamic SQL
        await dbRun(`UPDATE products SET name=?, price=?, stock=? WHERE id=?`, [p.name, p.price, JSON.stringify(p.stock), id]);
        res.json(p);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/products/:id', authenticateToken, async (req, res) => {
    try {
        await dbRun("DELETE FROM products WHERE id = ?", [req.params.id]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/locations', authenticateToken, async (req, res) => {
    try {
        let sql = "SELECT * FROM locations";
        let params = [];
        if (req.user.role === 'WAREHOUSE_OWNER') {
            sql += " WHERE tenant_id = ?";
            params.push(req.user.tenantId);
        }
        const rows = await dbAll(sql, params);
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/customers', authenticateToken, async (req, res) => {
    try {
        const rows = await dbAll("SELECT * FROM customers");
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/customers', authenticateToken, async (req, res) => {
    try {
        const c = req.body;
        await dbRun("INSERT INTO customers (id, name, email) VALUES (?, ?, ?)", [c.id || Date.now(), c.name, c.email]);
        res.status(201).json(c);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/suppliers', authenticateToken, async (req, res) => {
    try {
        const rows = await dbAll("SELECT * FROM suppliers");
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/sales', authenticateToken, async (req, res) => {
    try {
        const rows = await dbAll("SELECT * FROM sales");
        const sales = rows.map(r => ({ ...r, items: JSON.parse(r.items || '[]') }));
        res.json(sales);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/sales', authenticateToken, async (req, res) => {
    try {
        const s = req.body;
        const itemsJson = JSON.stringify(s.items);
        await dbRun(`INSERT INTO sales (id, date, items, totalAmount, subtotal, customerId, locationId, paymentMethod) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [s.id || `sale-${Date.now()}`, s.date, itemsJson, s.totalAmount, s.subtotal, s.customerId, s.locationId, s.paymentMethod]);
        res.status(201).json(s);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/transfers', authenticateToken, async (req, res) => {
    try {
        const rows = await dbAll("SELECT * FROM transfers");
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/users', authenticateToken, async (req, res) => {
    try {
        let sql = "SELECT * FROM users";
        let params = [];
        // simplified auth check
        const rows = await dbAll(sql, params);
        const users = rows.map(u => ({
            ...u,
            managedLocationIds: JSON.parse(u.managed_location_ids || '[]'),
            permissions: JSON.parse(u.permissions || '[]')
        }));
        res.json(users);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/roles', authenticateToken, async (req, res) => {
    try {
        const rows = await dbAll("SELECT * FROM roles");
        const roles = rows.map(r => ({
            ...r,
            permissions: JSON.parse(r.permissions || '[]'),
            isSystem: !!r.is_system
        }));
        res.json(roles);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.listen(PORT, () => {
    console.log(`SQLite Server running on port ${PORT}`);
});
