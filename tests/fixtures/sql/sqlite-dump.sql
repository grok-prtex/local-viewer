PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, city TEXT, points INTEGER);
INSERT INTO customers VALUES(1,'田中 太郎','東京',120);
INSERT INTO customers VALUES(2,'Suzuki; Hanako','大阪',9007199254740993);
INSERT INTO customers VALUES(3,'O''Brien','Nagoya',7);
INSERT INTO customers VALUES(4,'佐藤','札幌',NULL);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), amount REAL, note TEXT);
INSERT INTO orders VALUES(1,1,1200.5,'1行目
2行目');
INSERT INTO orders VALUES(2,2,30,NULL);
CREATE INDEX idx_orders_customer ON orders(customer_id);
CREATE VIEW big_orders AS SELECT * FROM orders WHERE amount > 100;
CREATE TRIGGER trg AFTER INSERT ON orders BEGIN UPDATE customers SET points = points + 1 WHERE id = NEW.customer_id; END;
COMMIT;
