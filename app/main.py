"""Catalog with transactional stock, timeline and daily-summary storage."""
import json
import os
import re
import secrets
import sqlite3
from datetime import date, datetime, timezone

from flask import Flask, jsonify, request

from .common import Problem, bounded, connect, now, number, paging, payload, problem_response, text_field, user, worker

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 65536
app.register_error_handler(Problem, problem_response)
DDL = """
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY, sku TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 description TEXT NOT NULL, category TEXT NOT NULL, priceCents INTEGER NOT NULL, stock INTEGER NOT NULL CHECK(stock>=0),
 createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reservations(orderId TEXT PRIMARY KEY,userId TEXT NOT NULL,items TEXT NOT NULL,state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity(id TEXT PRIMARY KEY,orderId TEXT NOT NULL,userId TEXT NOT NULL,
 type TEXT NOT NULL,message TEXT NOT NULL,data TEXT NOT NULL,createdAt TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS activity_order ON activity(orderId, createdAt);
CREATE TABLE IF NOT EXISTS daily_reports(date TEXT PRIMARY KEY,summary TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS seed_receipts(version INTEGER PRIMARY KEY);
"""

def seed():
    with connect("catalog") as con:
        con.executescript(DDL)
        con.execute("BEGIN IMMEDIATE")
        if con.execute("SELECT 1 FROM seed_receipts WHERE version=1").fetchone():
            return
        stamp = now()
        con.executemany("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,?)", [
            ("000000000000000000000001", "SKU-1", "Warehouse Mug", "Ceramic travel mug", "home", 1299, 40, stamp, stamp),
            ("000000000000000000000002", "SKU-2", "Desk Lamp", "Rechargeable desk lamp", "home", 2499, 30, stamp, stamp),
        ])
        con.execute("INSERT INTO seed_receipts VALUES(1)")
seed()

def detail(con, product_id):
    row = con.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
    if not row:
        raise Problem(404, "NOT_FOUND", "Product not found")
    return dict(row)

@app.get("/health")
def health():
    try:
        with connect("catalog") as con:
            con.execute("SELECT 1 FROM products LIMIT 1").fetchone()
        return jsonify(status="ok", service="catalog", checks={"sqlite":"up"})
    except sqlite3.Error:
        return jsonify(status="error", service="catalog", checks={"sqlite":"down"}), 503

@app.get("/products")
def list_products():
    page, limit = paging()
    clauses, args = [], []
    if category := request.args.get("category"):
        clauses.append("category=?")
        args.append(category.lower())
    if q := request.args.get("q"):
        clauses.append("instr(lower(sku || ' ' || name || ' ' || description),lower(?))>0")
        args.append(q[:200])
    if (in_stock := request.args.get("inStock")) is not None:
        if in_stock not in ("true", "false"):
            raise Problem(400, "INVALID_QUERY", "inStock must be true or false")
        clauses.append("stock>0" if in_stock == "true" else "stock=0")
    order_by = {"name":"name COLLATE NOCASE", "newest":"createdAt DESC", "price_asc":"priceCents", "price_desc":"priceCents DESC"}
    order = order_by.get(request.args.get("sort", "name"))
    if order is None:
        raise Problem(400, "INVALID_QUERY", "Unknown sort")
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    with connect("catalog") as con:
        total = con.execute("SELECT COUNT(*) FROM products" + where, args).fetchone()[0]
        rows = con.execute("SELECT * FROM products" + where + f" ORDER BY {order}, id LIMIT ? OFFSET ?",
                           (*args, limit, (page-1)*limit)).fetchall()
    return jsonify(items=[dict(row) for row in rows], total=total, page=page, limit=limit)

def product_values(data):
    return (text_field(data,"name"), text_field({"description":data.get("description","")},"description",2000,0),
            text_field(data,"category",50).lower(), number(data,"priceCents",1), number(data,"stock",0))

@app.post("/products")
def create_product():
    user(admin=True)
    data = payload()
    sku = text_field(data,"sku",40).upper()
    if not re.fullmatch(r"[A-Z0-9][A-Z0-9-]{1,39}", sku):
        raise Problem(400, "INVALID_SKU", "Provide an alphanumeric SKU")
    product_id, stamp = secrets.token_hex(12), now()
    try:
        with connect("catalog") as con:
            con.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,?)",(product_id,sku,*product_values(data),stamp,stamp))
            return jsonify(detail(con,product_id)),201
    except sqlite3.IntegrityError:
        raise Problem(409, "SKU_EXISTS", "SKU already exists") from None

@app.get("/products/<product_id>")
def get_product(product_id):
    with connect("catalog") as con:
        return jsonify(detail(con, product_id))

@app.patch("/products/<product_id>")
def change_product(product_id):
    user(admin=True)
    data = payload()
    if not data or set(data) - {"name","description","category","priceCents","stock"}:
        raise Problem(400, "INVALID_BODY", "Provide recognized editable product fields")
    with connect("catalog") as con:
        con.execute("BEGIN IMMEDIATE")
        current = detail(con,product_id)
        con.execute("UPDATE products SET name=?,description=?,category=?,priceCents=?,stock=?,updatedAt=? WHERE id=?",
                    (*product_values({**current,**data}),now(),product_id))
        return jsonify(detail(con,product_id))

@app.delete("/products/<product_id>")
def delete_product(product_id):
    user(admin=True)
    with connect("catalog") as con:
        con.execute("BEGIN IMMEDIATE")
        detail(con,product_id)
        for row in con.execute("SELECT items FROM reservations WHERE state='RESERVED'"):
            if any(item["productId"] == product_id for item in json.loads(row["items"])):
                raise Problem(409, "ACTIVE_RESERVATION", "Product is reserved")
        con.execute("DELETE FROM products WHERE id=?",(product_id,))
    return "",204

@app.get("/products/<product_id>/stock")
def get_stock(product_id):
    with connect("catalog") as con:
        row = detail(con,product_id)
    return jsonify(productId=row["id"],sku=row["sku"],stock=row["stock"],inStock=row["stock"]>0)

@app.get("/categories")
def list_categories():
    with connect("catalog") as con:
        rows = con.execute("SELECT category, COUNT(*) AS count FROM products GROUP BY category ORDER BY category").fetchall()
    return jsonify(items=[dict(row) for row in rows])

def event(con, event_id, order_id, owner, kind, message, data):
    return con.execute("INSERT OR IGNORE INTO activity VALUES(?,?,?,?,?,?,?)",
        (event_id,order_id,owner,kind,message,json.dumps(data,sort_keys=True),now())).rowcount == 1

@app.get("/activity")
def list_activity():
    current = user()
    order_id = request.args.get("orderId")
    terms, vals = [], []
    for key,value in (("orderId",order_id),("userId",current["sub"] if current["role"]!="admin" else None),
                      ("type",request.args.get("type"))):
        if value:
            terms.append(key+"=?")
            vals.append(value)
    where = " WHERE "+" AND ".join(terms) if terms else ""
    direction = "ASC" if order_id else "DESC"
    with connect("catalog") as con:
        rows=con.execute("SELECT * FROM activity"+where+f" ORDER BY createdAt {direction}, rowid {direction} LIMIT ?",
            (*vals,bounded("limit",50,200))).fetchall()
    return jsonify(items=[{**dict(row),"data":json.loads(row["data"])} for row in rows])

def report_date(value):
    try:
        if date.fromisoformat(value).isoformat()==value:
            return value
    except ValueError:
        pass
    raise Problem(400,"INVALID_DATE","Provide YYYY-MM-DD")

@app.get("/reports/daily")
def get_report():
    user(admin=True)
    day = report_date(request.args.get("date",datetime.now(timezone.utc).date().isoformat()))
    with connect("catalog") as con:
        row=con.execute("SELECT summary FROM daily_reports WHERE date=?",(day,)).fetchone()
    if not row:
        raise Problem(404,"REPORT_NOT_FOUND","No report for this day")
    return jsonify(json.loads(row["summary"]))

@app.post("/internal/reports/<day>")
def write_report(day):
    worker()
    day, data = report_date(day), payload()
    statuses = data.get("ordersByStatus")
    if not isinstance(statuses,dict) or any(
        key not in ("PENDING","PROCESSED","FAILED","CANCELLED") or type(value) is not int or value < 0
        for key,value in statuses.items()
    ):
        raise Problem(400,"INVALID_BODY","Expected nonnegative counts by order status")
    count=number(data,"orderCount",0)
    if sum(statuses.values()) != count:
        raise Problem(400,"INVALID_BODY","Status counts must add up to orderCount")
    summary=dict(date=day,ordersByStatus=statuses,orderCount=count,revenueCents=number(data,"revenueCents",0),generatedAt=now())
    with connect("catalog") as con:
        con.execute("INSERT INTO daily_reports VALUES(?,?) ON CONFLICT(date) DO UPDATE SET summary=excluded.summary",
                    (day,json.dumps(summary,sort_keys=True)))
    return jsonify(summary)

@app.post("/internal/activity")
def write_activity():
    worker()
    data = payload()
    eid = text_field(data,"eventId")
    metadata = data.get("data",{})
    if not isinstance(metadata,dict):
        raise Problem(400,"INVALID_BODY","Expected data object")
    with connect("catalog") as con:
        written = event(con,eid,text_field(data,"orderId"),text_field(data,"userId"),
                        text_field(data,"type",60),text_field(data,"message"),metadata)
    return jsonify(eventId=eid,recorded=written)

@app.post("/internal/reservations")
def reserve_stock():
    worker()
    data=payload()
    order_id,owner=text_field(data,"orderId"),text_field(data,"userId")
    items=data.get("items")
    if not isinstance(items,list) or not 1<=len(items)<=20 or not all(isinstance(item,dict) for item in items):
        raise Problem(400,"INVALID_BODY","Expected 1–20 reservation lines")
    lines=[{"productId":text_field(item,"productId"),"quantity":number(item,"quantity",1,100)} for item in items]
    if len({item["productId"] for item in lines})!=len(lines):
        raise Problem(400,"DUPLICATE_PRODUCT","Only one reservation line per product")
    canonical=json.dumps(sorted(lines,key=lambda item:item["productId"]),sort_keys=True)
    with connect("catalog") as con:
        con.execute("BEGIN IMMEDIATE")
        existing=con.execute("SELECT * FROM reservations WHERE orderId=?",(order_id,)).fetchone()
        if existing:
            if existing["userId"]!=owner or existing["items"]!=canonical or existing["state"]!="RESERVED":
                raise Problem(409,"RESERVATION_CONFLICT","Reservation does not match active order")
            return jsonify(orderId=order_id,state="RESERVED")
        for item in lines:
            changed=con.execute("UPDATE products SET stock=stock-?,updatedAt=? WHERE id=? AND stock>=?",
                (item["quantity"],now(),item["productId"],item["quantity"])).rowcount
            if changed!=1:
                raise Problem(409,"INSUFFICIENT_STOCK","An item does not have the requested stock")
        con.execute("INSERT INTO reservations VALUES(?,?,?,'RESERVED')",(order_id,owner,canonical))
        event(con,"stock-reserved:"+order_id,order_id,owner,"STOCK_RESERVED","Stock reserved",{"itemCount":len(lines)})
    return jsonify(orderId=order_id,state="RESERVED"),201

@app.delete("/internal/reservations/<order_id>")
def release_stock(order_id):
    worker()
    with connect("catalog") as con:
        con.execute("BEGIN IMMEDIATE")
        row=con.execute("SELECT * FROM reservations WHERE orderId=?",(order_id,)).fetchone()
        if not row or row["state"]=="RELEASED":
            return jsonify(orderId=order_id,state="RELEASED")
        for item in json.loads(row["items"]):
            con.execute("UPDATE products SET stock=stock+?,updatedAt=? WHERE id=?", (item["quantity"],now(),item["productId"]))
        con.execute("UPDATE reservations SET state='RELEASED' WHERE orderId=?",(order_id,))
        event(con,"stock-released:"+order_id,order_id,row["userId"],"STOCK_RELEASED","Stock released",{})
    return jsonify(orderId=order_id,state="RELEASED")

if __name__=="__main__":
    app.run(host=os.environ.get("HOST","127.0.0.1"),port=int(os.environ.get("PORT","3003")),debug=False)

