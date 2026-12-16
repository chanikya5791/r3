package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sync"
)

type store struct {
	Stock        map[string]int            `json:"stock"`
	Reservations map[string]map[string]int `json:"reservations"`
}

type line struct {
	SKU      string `json:"sku"`
	Quantity int    `json:"quantity"`
}

func main() {
	path := os.Getenv("STOCK_DB")
	if path == "" {
		path = "stock.json"
	}
	data := store{map[string]int{"PEN": 12, "BOOK": 8}, map[string]map[string]int{}}
	if raw, err := os.ReadFile(path); err == nil {
		if err := json.Unmarshal(raw, &data); err != nil {
			log.Fatal(err)
		}
	} else if !os.IsNotExist(err) {
		log.Fatal(err)
	}
	var mu sync.Mutex
	mux := http.NewServeMux()
	respond := func(w http.ResponseWriter, status int, value any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		if value != nil {
			_ = json.NewEncoder(w).Encode(value)
		}
	}
	persist := func(next store) error {
		raw, err := json.Marshal(next)
		if err != nil {
			return err
		}
		tmp := path + ".tmp"
		if err := os.WriteFile(tmp, raw, 0600); err != nil {
			return err
		}
		if err := os.Rename(tmp, path); err != nil {
			return err
		}
		data = next
		return nil
	}
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, map[string]string{"status": "ok"}) })
	mux.HandleFunc("GET /inventory", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		respond(w, 200, data.Stock)
	})
	mux.HandleFunc("PATCH /inventory/{sku}", func(w http.ResponseWriter, r *http.Request) {
		var payload struct{ Available *int }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&payload) != nil || payload.Available == nil || *payload.Available < 0 {
			respond(w, 400, map[string]string{"error": "invalid_stock"})
			return
		}
		mu.Lock()
		defer mu.Unlock()
		next := store{map[string]int{}, data.Reservations}
		for sku, n := range data.Stock {
			next.Stock[sku] = n
		}
		next.Stock[r.PathValue("sku")] = *payload.Available
		if err := persist(next); err != nil {
			respond(w, 500, map[string]string{"error": "persistence_failed"})
			return
		}
		respond(w, 200, map[string]any{"sku": r.PathValue("sku"), "available": *payload.Available})
	})
	mux.HandleFunc("POST /availability", func(w http.ResponseWriter, r *http.Request) {
		var payload struct{ Items []line }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&payload) != nil || len(payload.Items) < 1 || len(payload.Items) > 20 {
			respond(w, 400, map[string]string{"error": "invalid_items"})
			return
		}
		mu.Lock()
		defer mu.Unlock()
		rows := make([]map[string]any, 0, len(payload.Items))
		for _, item := range payload.Items {
			rows = append(rows, map[string]any{"sku": item.SKU, "available": data.Stock[item.SKU]})
		}
		respond(w, 200, map[string]any{"items": rows})
	})
	mux.HandleFunc("PUT /reservations/{orderId}", func(w http.ResponseWriter, r *http.Request) {
		var payload struct{ Items []line }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&payload) != nil || len(payload.Items) < 1 || len(payload.Items) > 20 {
			respond(w, 400, map[string]string{"error": "invalid_items"})
			return
		}
		orderID := r.PathValue("orderId")
		requested := map[string]int{}
		for _, item := range payload.Items {
			if item.SKU == "" || item.Quantity < 1 || item.Quantity > 100 {
				respond(w, 400, map[string]string{"error": "invalid_line"})
				return
			}
			requested[item.SKU] += item.Quantity
		}
		mu.Lock()
		defer mu.Unlock()
		if saved, exists := data.Reservations[orderID]; exists {
			match := len(saved) == len(requested)
			for sku, n := range requested {
				match = match && saved[sku] == n
			}
			if !match {
				respond(w, 409, map[string]string{"error": "reservation_conflict"})
				return
			}
			respond(w, 200, map[string]string{"status": "reserved"})
			return
		}
		next := store{map[string]int{}, map[string]map[string]int{}}
		for sku, n := range data.Stock {
			next.Stock[sku] = n
		}
		for id, lines := range data.Reservations {
			next.Reservations[id] = lines
		}
		for sku, n := range requested {
			if next.Stock[sku] < n {
				respond(w, 409, map[string]string{"error": "insufficient_stock"})
				return
			}
			next.Stock[sku] -= n
		}
		next.Reservations[orderID] = requested
		if err := persist(next); err != nil {
			respond(w, 500, map[string]string{"error": "persistence_failed"})
			return
		}
		respond(w, 200, map[string]string{"status": "reserved"})
	})
	port := os.Getenv("CATALOG_PORT")
	if port == "" {
		port = "18103"
	}
	log.Fatal(http.ListenAndServe("127.0.0.1:"+port, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Request-Id", r.Header.Get("X-Request-Id"))
		mux.ServeHTTP(w, r)
	})))
}
