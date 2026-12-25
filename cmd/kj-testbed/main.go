package main

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/kjbill"

	"github.com/shopspring/decimal"
)

//go:embed page.html
var pageHTML []byte

func main() {
	path := os.Getenv("KJ_TESTBED_DSN")
	if path == "" {
		path = "kj-testbed.db"
	}
	store, err := kjbill.Open(path)
	if err != nil {
		log.Fatal(err)
	}
	defer store.Close()
	store.StartPendingLoop()

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(pageHTML)
	})
	mux.HandleFunc("/api/catalog", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"cases": kjbill.ListCases()})
	})
	mux.HandleFunc("/api/run", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			IDs []string `json:"ids"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		results := kjbill.RunCaseIDs(body.IDs)
		pass := 0
		for _, item := range results {
			if item.Pass {
				pass++
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"result": statusWord(pass, len(results)),
			"pass":   pass,
			"total":  len(results),
			"cases":  results,
		})
	}))
	mux.HandleFunc("/run", func(w http.ResponseWriter, r *http.Request) {
		results := kjbill.RunCases()
		pass := 0
		for _, item := range results {
			if item.Pass {
				pass++
			}
		}
		if r.URL.Query().Get("format") == "json" {
			writeJSON(w, http.StatusOK, map[string]any{"pass": pass, "total": len(results), "cases": results})
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprintf(w, "<!doctype html><meta charset=utf-8><title>kj-testbed</title><h1>内置用例 %d/%d</h1><table border=1 cellpadding=6>", pass, len(results))
		for _, item := range results {
			mark := "失败"
			if item.Pass {
				mark = "通过"
			}
			fmt.Fprintf(w, "<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>", item.ID, html(item.Name), mark, html(item.Detail))
		}
		fmt.Fprint(w, "</table><p><a href=/>返回</a></p>")
	})
	mux.HandleFunc("/api/customer", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			id, _ := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
			view, viewErr := store.View(id)
			if viewErr != nil {
				writeErr(w, viewErr)
				return
			}
			writeJSON(w, http.StatusOK, view)
			return
		}
		var body struct {
			Name        string `json:"name"`
			MaxInflight int    `json:"max_inflight"`
			RPM         int    `json:"rpm"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		id, createErr := store.CreateCustomer(body.Name, body.MaxInflight, body.RPM)
		if createErr != nil {
			writeErr(w, createErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"id": id})
	})
	mux.HandleFunc("/api/wallet", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			CustomerID int64  `json:"customer_id"`
			Amount     string `json:"amount"`
			Reason     string `json:"reason"`
			Operator   string `json:"operator"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		amount, parseErr := decimal.NewFromString(body.Amount)
		if parseErr != nil {
			writeErr(w, parseErr)
			return
		}
		if postErr := store.WalletPost(body.CustomerID, amount, body.Reason, body.Operator); postErr != nil {
			writeErr(w, postErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	}))
	mux.HandleFunc("/api/plan", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Title        string `json:"title"`
			Included     string `json:"included"`
			Tokens5h     int64  `json:"limit_tokens_5h"`
			Requests5h   int64  `json:"limit_requests_5h"`
			TokensWeek   int64  `json:"limit_tokens_week"`
			RequestsWeek int64  `json:"limit_requests_week"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		id, planErr := store.CreatePlan(body.Title, body.Included, body.Tokens5h, body.Requests5h, body.TokensWeek, body.RequestsWeek)
		if planErr != nil {
			writeErr(w, planErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"id": id})
	}))
	mux.HandleFunc("/api/bind", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			CustomerID int64 `json:"customer_id"`
			PlanID     int64 `json:"plan_id"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		id, bindErr := store.BindPlan(body.CustomerID, body.PlanID)
		if bindErr != nil {
			writeErr(w, bindErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"id": id})
	}))
	mux.HandleFunc("/api/fallback", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			CustomerID int64 `json:"customer_id"`
			Enabled    bool  `json:"enabled"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		if fbErr := store.SetWalletFallback(body.CustomerID, body.Enabled); fbErr != nil {
			writeErr(w, fbErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	}))
	mux.HandleFunc("/api/key", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			CustomerID int64 `json:"customer_id"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		plain, id, keyErr := store.IssueKey(body.CustomerID)
		if keyErr != nil {
			writeErr(w, keyErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"key": plain, "key_id": id})
	}))
	mux.HandleFunc("/api/price", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Model     string `json:"model"`
			Modality  string `json:"modality"`
			UnitPrice string `json:"unit_price"`
			Unit      string `json:"unit"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		version, priceErr := store.PublishPrice(body.Model, body.Modality, body.UnitPrice, body.Unit)
		if priceErr != nil {
			writeErr(w, priceErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"version": version})
	}))
	mux.HandleFunc("/api/open", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Model    string `json:"model"`
			Modality string `json:"modality"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		if openErr := store.OpenPrice(body.Model, body.Modality); openErr != nil {
			writeErr(w, openErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	}))
	mux.HandleFunc("/api/admit", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			RequestID      string `json:"request_id"`
			CustomerID     int64  `json:"customer_id"`
			KeyID          int64  `json:"key_id"`
			Model          string `json:"model"`
			Modality       string `json:"modality"`
			TokenUpper     int64  `json:"token_upper"`
			CostUpper      string `json:"cost_upper"`
			CostSet        bool   `json:"cost_set"`
			CountAsPackage bool   `json:"count_as_package"`
			Async          bool   `json:"async"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		req := kjbill.AdmitRequest{
			RequestID: body.RequestID, CustomerID: body.CustomerID, KeyID: body.KeyID,
			Model: body.Model, Modality: body.Modality, TokenUpper: body.TokenUpper,
			CostSet: body.CostSet, CountAsPackage: body.CountAsPackage, Async: body.Async,
		}
		if body.CostUpper != "" {
			cost, parseErr := decimal.NewFromString(body.CostUpper)
			if parseErr != nil {
				writeErr(w, parseErr)
				return
			}
			req.CostUpper = cost
		}
		res, admitErr := store.Admit(req)
		if admitErr != nil {
			writeErr(w, admitErr)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}))
	mux.HandleFunc("/api/settle", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			RequestID    string `json:"request_id"`
			ActualCost   string `json:"actual_cost"`
			CostSet      bool   `json:"cost_set"`
			ActualTokens int64  `json:"actual_tokens"`
			TaskID       string `json:"task_id"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		in := kjbill.SettleRequest{CostSet: body.CostSet, ActualTokens: body.ActualTokens, TaskID: body.TaskID}
		if body.ActualCost != "" {
			cost, parseErr := decimal.NewFromString(body.ActualCost)
			if parseErr != nil {
				writeErr(w, parseErr)
				return
			}
			in.ActualCost = cost
		}
		if settleErr := store.Settle(body.RequestID, in); settleErr != nil {
			writeErr(w, settleErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	}))
	mux.HandleFunc("/api/release", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			RequestID string `json:"request_id"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		if relErr := store.Release(body.RequestID); relErr != nil {
			writeErr(w, relErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	}))
	mux.HandleFunc("/api/pending", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			RequestID string `json:"request_id"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		if pendErr := store.MarkPending(body.RequestID); pendErr != nil {
			writeErr(w, pendErr)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	}))
	mux.HandleFunc("/api/clock", post(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Unix int64 `json:"unix"`
		}
		if !readJSON(w, r, &body) {
			return
		}
		store.SetNow(time.Unix(body.Unix, 0).UTC())
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	}))

	port := os.Getenv("KJ_TESTBED_PORT")
	if port == "" {
		port = "3011"
	}
	log.Printf("kj-testbed http://127.0.0.1:%s", port)
	log.Fatal(http.ListenAndServe(":"+port, mux))
}

func statusWord(pass, total int) string {
	if total > 0 && pass == total {
		return "PASS"
	}
	return "FAIL"
}

func post(fn http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "POST only", http.StatusMethodNotAllowed)
			return
		}
		fn(w, r)
	}
}

func readJSON(w http.ResponseWriter, r *http.Request, dest any) bool {
	if err := json.NewDecoder(r.Body).Decode(dest); err != nil {
		writeErr(w, err)
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func writeErr(w http.ResponseWriter, err error) {
	status := http.StatusBadRequest
	payload := map[string]any{"ok": false, "message": err.Error()}
	var be *kjbill.BillError
	if errors.As(err, &be) {
		status = be.HTTP
		if status == 0 {
			status = http.StatusBadRequest
		}
		payload["code"] = be.Code
		payload["window"] = be.Window
		payload["metric"] = be.Metric
		payload["request_id"] = be.RequestID
		payload["retry_at"] = be.RetryAt
	}
	writeJSON(w, status, payload)
}

func html(s string) string {
	out := ""
	for _, r := range s {
		switch r {
		case '<':
			out += "&lt;"
		case '&':
			out += "&amp;"
		default:
			out += string(r)
		}
	}
	return out
}
