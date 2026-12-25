package model

import (
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
)

// migrateTopUpYuanColumns stores amount and money as text on SQLite so a
// 12-decimal yuan value is not rounded by REAL affinity. Existing numbers are
// copied as text; they are not rescaled.
func migrateTopUpYuanColumns() error {
	if DB == nil || !common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		return nil
	}
	if !DB.Migrator().HasTable(&TopUp{}) {
		return nil
	}

	type columnInfo struct {
		Cid       int
		Name      string
		Type      string
		Notnull   int
		DfltValue *string
		Pk        int
	}
	var cols []columnInfo
	if err := DB.Raw("PRAGMA table_info(top_ups)").Scan(&cols).Error; err != nil {
		return err
	}
	amountType := ""
	for _, col := range cols {
		if strings.EqualFold(col.Name, "amount") {
			amountType = col.Type
		}
	}
	if amountType == "" || strings.EqualFold(amountType, "text") {
		return nil
	}

	var indexSQL []string
	if err := DB.Raw(
		"SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'top_ups' AND sql IS NOT NULL",
	).Scan(&indexSQL).Error; err != nil {
		return err
	}

	defs := make([]string, 0, len(cols))
	names := make([]string, 0, len(cols))
	selects := make([]string, 0, len(cols))
	for _, col := range cols {
		quoted := quoteSQLiteIdent(col.Name)
		names = append(names, quoted)
		colType := col.Type
		expr := quoted
		if strings.EqualFold(col.Name, "amount") || strings.EqualFold(col.Name, "money") {
			colType = "TEXT"
			expr = "CAST(" + quoted + " AS TEXT)"
		}
		def := quoted + " " + colType
		if col.Pk > 0 {
			def += " PRIMARY KEY"
		}
		defs = append(defs, def)
		selects = append(selects, expr)
	}

	createSQL := "CREATE TABLE top_ups__yuan (" + strings.Join(defs, ", ") + ")"
	insertSQL := "INSERT INTO top_ups__yuan (" + strings.Join(names, ", ") + ") SELECT " + strings.Join(selects, ", ") + " FROM top_ups"

	return DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec(createSQL).Error; err != nil {
			return err
		}
		if err := tx.Exec(insertSQL).Error; err != nil {
			return err
		}
		if err := tx.Exec("DROP TABLE top_ups").Error; err != nil {
			return err
		}
		if err := tx.Exec("ALTER TABLE top_ups__yuan RENAME TO top_ups").Error; err != nil {
			return err
		}
		for _, sql := range indexSQL {
			if strings.TrimSpace(sql) == "" {
				continue
			}
			if err := tx.Exec(sql).Error; err != nil {
				return fmt.Errorf("restore top_ups index: %w", err)
			}
		}
		// UNIQUE constraints live in SQLite autoindexes with NULL sql, so they
		// are not in indexSQL. Recreate the trade_no uniqueness from the model.
		if err := tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS uni_top_ups_trade_no ON top_ups(trade_no)").Error; err != nil {
			return fmt.Errorf("restore top_ups trade_no unique index: %w", err)
		}
		return nil
	})
}

func quoteSQLiteIdent(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}
