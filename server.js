require("dotenv").config();
const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const helmet = require("helmet");
const bcrypt = require("bcryptjs");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ADMIN_LOGIN = process.env.ADMIN_LOGIN || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  console.error("Ошибка: не задана переменная DATABASE_URL (адрес базы PostgreSQL).");
  process.exit(1);
}
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error("Ошибка: задайте SESSION_SECRET длиной не менее 32 символов.");
  process.exit(1);
}
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error("Ошибка: задайте ADMIN_PASSWORD длиной не менее 12 символов.");
  process.exit(1);
}

// SSL для внешних подключений к PostgreSQL.
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});
const passwordHash = bcrypt.hashSync(ADMIN_PASSWORD, 12);

app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  name: "lavka.sid",
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: "auto",
    maxAge: 2 * 60 * 60 * 1000
  }
}));

function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ error: "Требуется вход администратора" });
}

app.use(express.static(path.join(__dirname, "public"), { index: "index.html" }));

app.get("/api/products", async (req, res) => {
  try {
    const result = await pool.query("SELECT id, name, price, description AS desc, emoji FROM products ORDER BY id");
    res.json(result.rows);
  } catch (err) {
    console.error("Не удалось получить товары:", err.message);
    res.status(500).json({ error: "Не удалось загрузить товары" });
  }
});

app.post("/api/login", (req, res) => {
  const { login, password } = req.body || {};
  if (typeof login !== "string" || typeof password !== "string" ||
      login !== ADMIN_LOGIN || !bcrypt.compareSync(password, passwordHash)) {
    return res.status(401).json({ error: "Неверный логин или пароль" });
  }
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Не удалось создать сессию" });
    req.session.isAdmin = true;
    req.session.save(saveErr => {
      if (saveErr) return res.status(500).json({ error: "Не удалось сохранить сессию" });
      res.json({ ok: true });
    });
  });
});

app.get("/api/session", (req, res) => res.json({ isAdmin: !!(req.session && req.session.isAdmin) }));
app.post("/api/logout", requireAdmin, (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.post("/api/products", requireAdmin, async (req, res) => {
  const { name, price, desc, emoji } = req.body || {};
  const amount = Number(price);
  if (typeof name !== "string" || !name.trim() || name.length > 80 ||
      !Number.isFinite(amount) || amount <= 0 || amount > 100000000 ||
      typeof desc !== "string" || !desc.trim() || desc.length > 250) {
    return res.status(400).json({ error: "Проверьте название, цену и описание" });
  }
  try {
    const result = await pool.query(
      "INSERT INTO products (name, price, description, emoji) VALUES ($1, $2, $3, $4) RETURNING id, name, price, description AS desc, emoji",
      [name.trim(), amount, desc.trim(), typeof emoji === "string" && emoji.trim() ? emoji.trim().slice(0, 8) : "📦"]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error("Не удалось добавить товар:", err.message);
    res.status(500).json({ error: "Не удалось добавить товар" });
  }
});

app.delete("/api/products/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return res.status(400).json({ error: "Некорректный ID товара" });
  try {
    const result = await pool.query("DELETE FROM products WHERE id = $1", [id]);
    if (!result.rowCount) return res.status(404).json({ error: "Товар не найден" });
    res.json({ ok: true });
  } catch (err) {
    console.error("Не удалось удалить товар:", err.message);
    res.status(500).json({ error: "Не удалось удалить товар" });
  }
});

app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "public", "admin.html")));

async function start() {
  await pool.query(`CREATE TABLE IF NOT EXISTS products (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(80) NOT NULL,
    price NUMERIC(12,2) NOT NULL CHECK (price > 0),
    description VARCHAR(250) NOT NULL,
    emoji VARCHAR(8) NOT NULL DEFAULT '📦'
  )`);
  const count = await pool.query("SELECT COUNT(*)::int AS count FROM products");
  if (count.rows[0].count === 0) {
    const seeds = [{"id": 1, "name": "Городской рюкзак", "price": 2490, "desc": "Удобный рюкзак на каждый день.", "emoji": "🎒"}, {"id": 2, "name": "Керамическая кружка", "price": 590, "desc": "Лаконичная кружка для любимых напитков.", "emoji": "☕"}, {"id": 3, "name": "Настольная лампа", "price": 1890, "desc": "Мягкий свет для работы и отдыха.", "emoji": "💡"}, {"id": 4, "name": "Блокнот", "price": 350, "desc": "Для идей, планов и заметок.", "emoji": "📓"}, {"id": 5, "name": "Беспроводные наушники", "price": 3290, "desc": "Комфортное звучание для музыки и звонков.", "emoji": "🎧"}, {"id": 6, "name": "Термобутылка", "price": 1190, "desc": "Сохраняет температуру напитка в течение дня.", "emoji": "🧴"}, {"id": 7, "name": "Настольный органайзер", "price": 790, "desc": "Помогает поддерживать порядок на рабочем столе.", "emoji": "🗂️"}, {"id": 8, "name": "Плед мягкий", "price": 1590, "desc": "Уютный плед для дома и отдыха.", "emoji": "🧣"}, {"id": 9, "name": "Портативная колонка", "price": 2790, "desc": "Компактная колонка для любимой музыки.", "emoji": "🔊"}, {"id": 10, "name": "Сумка-шоппер", "price": 490, "desc": "Лёгкая и вместительная сумка на каждый день.", "emoji": "🛍️"}, {"id": 11, "name": "Механическая клавиатура", "price": 4590, "desc": "Удобная клавиатура для работы и учёбы.", "emoji": "⌨️"}, {"id": 12, "name": "Беспроводная мышь", "price": 1290, "desc": "Точная и удобная мышь для компьютера.", "emoji": "🖱️"}, {"id": 13, "name": "Коврик для мыши", "price": 390, "desc": "Большая гладкая поверхность для мыши.", "emoji": "🖥️"}, {"id": 14, "name": "Power Bank", "price": 2190, "desc": "Дополнительный заряд для смартфона в дороге.", "emoji": "🔋"}, {"id": 15, "name": "Чехол для телефона", "price": 690, "desc": "Практичная защита смартфона от царапин.", "emoji": "📱"}, {"id": 16, "name": "Солнцезащитные очки", "price": 1490, "desc": "Лаконичный аксессуар для солнечных дней.", "emoji": "🕶️"}, {"id": 17, "name": "Настольные часы", "price": 990, "desc": "Минималистичные часы для рабочего стола.", "emoji": "⏰"}, {"id": 18, "name": "Кашпо для растений", "price": 550, "desc": "Стильное кашпо для домашнего интерьера.", "emoji": "🪴"}, {"id": 19, "name": "Набор полотенец", "price": 1290, "desc": "Мягкие хлопковые полотенца для дома.", "emoji": "🧺"}, {"id": 20, "name": "Ароматическая свеча", "price": 650, "desc": "Создаёт приятную атмосферу и уют.", "emoji": "🕯️"}, {"id": 21, "name": "Ланч-бокс", "price": 890, "desc": "Удобный контейнер для обеда с собой.", "emoji": "🍱"}, {"id": 22, "name": "Зонт складной", "price": 1090, "desc": "Компактный зонт для прогулок и поездок.", "emoji": "☂️"}, {"id": 23, "name": "Кошелёк", "price": 1390, "desc": "Небольшой кошелёк для карт и наличных.", "emoji": "👛"}, {"id": 24, "name": "Фитнес-бутылка", "price": 490, "desc": "Лёгкая бутылка для тренировок и прогулок.", "emoji": "🥤"}];
    for (const p of seeds) {
      await pool.query(
        "INSERT INTO products (id, name, price, description, emoji) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING",
        [p.id, p.name, p.price, p.desc, p.emoji]
      );
    }
    await pool.query("SELECT setval(pg_get_serial_sequence('products', 'id'), COALESCE((SELECT MAX(id) FROM products), 1))");
  }
  app.listen(PORT, () => console.log(`Лавка запущена на порту ${PORT}`));
}

start().catch(err => {
  console.error("Не удалось запустить приложение:", err);
  process.exit(1);
});