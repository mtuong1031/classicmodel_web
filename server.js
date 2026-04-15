require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const { Sequelize, DataTypes, Op } = require("sequelize");

const DB_NAME = process.env.DB_NAME;
const DB_USER = process.env.DB_USER;
const DB_PASS = process.env.DB_PASS;
const DB_HOST = process.env.DB_HOST;
const DB_PORT = process.env.DB_PORT ? parseInt(process.env.DB_PORT, 10) : 3306;

const sequelize = new Sequelize(DB_NAME, DB_USER, DB_PASS, {
  host: DB_HOST,
  port: DB_PORT,
  dialect: "mysql",
  logging: false,
});

const ProductLine = sequelize.define(
  "ProductLine",
  {
    productLine: { type: DataTypes.STRING, primaryKey: true },
    textDescription: DataTypes.TEXT,
  },
  {
    tableName: "productlines",
    timestamps: false,
  },
);

const Product = sequelize.define(
  "Product",
  {
    productCode: { type: DataTypes.STRING, primaryKey: true },
    productName: DataTypes.STRING,
    productLine: DataTypes.STRING,
    productScale: DataTypes.STRING,
    productVendor: DataTypes.STRING,
    buyPrice: DataTypes.DECIMAL,
    quantityInStock: DataTypes.SMALLINT,
    productDescription: DataTypes.TEXT,
  },
  {
    tableName: "products",
    timestamps: false,
  },
);

const Customer = sequelize.define(
  "Customer",
  {
    customerNumber: { type: DataTypes.INTEGER, primaryKey: true },
    customerName: DataTypes.STRING,
    contactLastName: DataTypes.STRING,
    contactFirstName: DataTypes.STRING,
  },
  {
    tableName: "customers",
    timestamps: false,
  },
);

const Order = sequelize.define(
  "Order",
  {
    orderNumber: { type: DataTypes.INTEGER, primaryKey: true },
    orderDate: DataTypes.DATE,
  },
  {
    tableName: "orders",
    timestamps: false,
  },
);

const OrderDetail = sequelize.define(
  "OrderDetail",
  {
    orderNumber: { type: DataTypes.INTEGER, primaryKey: true },
    productCode: { type: DataTypes.STRING, primaryKey: true },
    quantityOrdered: DataTypes.INTEGER,
    priceEach: DataTypes.DECIMAL,
  },
  {
    tableName: "orderdetails",
    timestamps: false,
  },
);

Product.belongsTo(ProductLine, {
  foreignKey: "productLine",
  targetKey: "productLine",
});
OrderDetail.belongsTo(Product, {
  foreignKey: "productCode",
  targetKey: "productCode",
});
OrderDetail.belongsTo(Order, {
  foreignKey: "orderNumber",
  targetKey: "orderNumber",
});
Order.hasMany(OrderDetail, { foreignKey: "orderNumber" });
Customer.hasMany(Order, { foreignKey: "customerNumber" });

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

app.get("/api/products", async (req, res) => {
  try {
    const search = req.query.search || "";
    const products = await Product.findAll({
      where: {
        productName: {
          [Op.like]: `%${search}%`,
        },
      },
      attributes: [
        "productCode",
        "productName",
        "productLine",
        "buyPrice",
        "quantityInStock",
      ],
      limit: 100,
    });
    res.json(products);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/search/orders", async (req, res) => {
  try {
    const customer = req.query.customer || "";
    const product = req.query.product || "";
    const fromDate = req.query.from || "";
    const toDate = req.query.to || "";

    const whereClauses = [
      "c.customerName LIKE :customer",
      "p.productName LIKE :product",
    ];
    const replacements = {
      customer: `%${customer}%`,
      product: `%${product}%`,
    };

    if (fromDate) {
      whereClauses.push("o.orderDate >= :fromDate");
      replacements.fromDate = fromDate;
    }
    if (toDate) {
      whereClauses.push("o.orderDate <= :toDate");
      replacements.toDate = toDate;
    }

    const rows = await sequelize.query(
      `SELECT o.orderNumber, o.orderDate, c.customerNumber, c.customerName,
              p.productCode, p.productName, pl.productLine,
              od.quantityOrdered, od.priceEach,
              (od.quantityOrdered * od.priceEach) AS total
       FROM orders o
       JOIN customers c ON o.customerNumber = c.customerNumber
       JOIN orderdetails od ON o.orderNumber = od.orderNumber
       JOIN products p ON od.productCode = p.productCode
       JOIN productlines pl ON p.productLine = pl.productLine
       WHERE ${whereClauses.join(" AND ")}
       ORDER BY o.orderDate DESC
       LIMIT 200`,
      { replacements, type: Sequelize.QueryTypes.SELECT },
    );

    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/stats/summary", async (req, res) => {
  try {
    const totalProducts = await Product.count();
    const totalCustomers = await Customer.count();
    const totalOrders = await Order.count();
    const totalRevenueResult = await sequelize.query(
      `SELECT SUM(od.quantityOrdered * od.priceEach) AS totalRevenue FROM orderdetails od`,
      { type: Sequelize.QueryTypes.SELECT },
    );
    const totalRevenue = parseFloat(totalRevenueResult[0].totalRevenue || 0);
    const avgOrderValue = totalOrders ? totalRevenue / totalOrders : 0;
    const topProductLine = await sequelize.query(
      `SELECT p.productLine, pl.textDescription, SUM(od.quantityOrdered * od.priceEach) AS revenue
       FROM products p
       JOIN orderdetails od ON p.productCode = od.productCode
       JOIN productlines pl ON p.productLine = pl.productLine
       GROUP BY p.productLine, pl.textDescription
       ORDER BY revenue DESC
       LIMIT 1`,
      { type: Sequelize.QueryTypes.SELECT },
    );
    const topCustomer = await sequelize.query(
      `SELECT c.customerNumber, c.customerName, SUM(od.quantityOrdered * od.priceEach) AS revenue
       FROM customers c
       JOIN orders o ON c.customerNumber = o.customerNumber
       JOIN orderdetails od ON o.orderNumber = od.orderNumber
       GROUP BY c.customerNumber, c.customerName
       ORDER BY revenue DESC
       LIMIT 1`,
      { type: Sequelize.QueryTypes.SELECT },
    );

    res.json({
      totalProducts,
      totalCustomers,
      totalOrders,
      totalRevenue,
      avgOrderValue,
      topProductLine: topProductLine[0] || null,
      topCustomer: topCustomer[0] || null,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/stats/revenue-monthly", async (req, res) => {
  try {
    const rows = await sequelize.query(
      `SELECT YEAR(o.orderDate) AS year, MONTH(o.orderDate) AS month, SUM(od.quantityOrdered * od.priceEach) AS revenue
       FROM orders o
       JOIN orderdetails od ON o.orderNumber = od.orderNumber
       GROUP BY YEAR(o.orderDate), MONTH(o.orderDate)
       ORDER BY YEAR(o.orderDate), MONTH(o.orderDate)`,
      { type: Sequelize.QueryTypes.SELECT },
    );

    const labels = rows.map(
      (r) => `${r.year}-${String(r.month).padStart(2, "0")}`,
    );
    const data = rows.map((r) => parseFloat(r.revenue));

    res.json({ labels, data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/pivot/customers-products", async (req, res) => {
  try {
    const rows = await sequelize.query(
      `SELECT c.customerNumber, c.customerName, pl.productLine, SUM(od.quantityOrdered) AS totalQuantity
       FROM customers c
       JOIN orders o ON c.customerNumber = o.customerNumber
       JOIN orderdetails od ON o.orderNumber = od.orderNumber
       JOIN products p ON od.productCode = p.productCode
       JOIN productlines pl ON p.productLine = pl.productLine
       GROUP BY c.customerNumber, c.customerName, pl.productLine
       ORDER BY c.customerNumber, pl.productLine`,
      { type: Sequelize.QueryTypes.SELECT },
    );

    const productLines = [...new Set(rows.map((row) => row.productLine))];
    const table = {};
    rows.forEach((row) => {
      const key = row.customerNumber;
      if (!table[key]) {
        table[key] = {
          customerNumber: row.customerNumber,
          customerName: row.customerName,
        };
      }
      table[key][row.productLine] = parseInt(row.totalQuantity, 10);
    });

    const data = Object.values(table).map((customer) => {
      productLines.forEach((line) => {
        if (!Object.prototype.hasOwnProperty.call(customer, line)) {
          customer[line] = 0;
        }
      });
      return customer;
    });

    res.json({ productLines, data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

const port = process.env.PORT || 3000;

sequelize
  .authenticate()
  .then(() => {
    console.log("Connected to classicmodels database");
    app.listen(port, () =>
      console.log(`Server listening on http://localhost:${port}`),
    );
  })
  .catch((error) => {
    console.error("Unable to connect to database:");
    console.error(error);
    if (error.original) console.error("Original error:", error.original);
    if (error.stack) console.error(error.stack);
    process.exit(1);
  });
