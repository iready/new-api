package kjbill

import (
	"log"
	"os"
	"strings"
	"time"
)

var global *Store

func Enabled() bool {
	return os.Getenv("KJ_BILLING") == "1"
}

func Global() *Store {
	return global
}

func InitFromEnv() error {
	if !Enabled() {
		return nil
	}
	path := os.Getenv("KJ_BILLING_DSN")
	if path == "" {
		path = "kj-billing.db"
	}
	s, err := Open(path)
	if err != nil {
		return err
	}
	global = s
	s.StartPendingLoop()
	return nil
}

func (s *Store) StartPendingLoop() {
	go s.pendingLoop()
}

func (s *Store) pendingLoop() {
	tick := time.NewTicker(5 * time.Minute)
	defer tick.Stop()
	for range tick.C {
		ids, err := s.PendingAlerts()
		if err != nil || len(ids) == 0 {
			continue
		}
		log.Printf("kjbill pending_reconciliation >24h: %s", strings.Join(ids, ","))
	}
}
