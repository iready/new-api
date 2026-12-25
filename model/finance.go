package model

import (
	"strconv"
	"strings"

	"gorm.io/gorm"
)

// FinanceLedger is one append-only wallet line. Amount is the quota delta.
type FinanceLedger struct {
	Id           int    `json:"id" gorm:"primaryKey"`
	UserId       int    `json:"user_id" gorm:"index"`
	Username     string `json:"username,omitempty" gorm:"-"`
	Kind         string `json:"kind" gorm:"type:varchar(16);index"`
	Amount       int    `json:"amount"`
	Reason       string `json:"reason" gorm:"type:varchar(200)"`
	OperatorId   int    `json:"operator_id"`
	OperatorName string `json:"operator_name,omitempty" gorm:"-"`
	RequestId    string `json:"request_id" gorm:"type:varchar(64);index;default:''"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint;index"`
}

// FinancePending is a call left for a person to check. No auto refund.
type FinancePending struct {
	Id           int    `json:"id" gorm:"primaryKey"`
	RequestId    string `json:"request_id" gorm:"type:varchar(64);index"`
	TaskId       string `json:"task_id" gorm:"type:varchar(128);default:''"`
	UserId       int    `json:"user_id" gorm:"index"`
	Username     string `json:"username,omitempty" gorm:"-"`
	NextCheckAt  int64  `json:"next_check_at" gorm:"bigint"`
	ManualAt     int64  `json:"manual_at" gorm:"bigint"`
	Note         string `json:"note" gorm:"type:varchar(200)"`
	OperatorId   int    `json:"operator_id"`
	OperatorName string `json:"operator_name,omitempty" gorm:"-"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint;index"`
}

// FinanceDiff is one reconciliation difference a person recorded.
type FinanceDiff struct {
	Id           int    `json:"id" gorm:"primaryKey"`
	RequestId    string `json:"request_id" gorm:"type:varchar(64);index"`
	UserId       int    `json:"user_id" gorm:"index"`
	Username     string `json:"username,omitempty" gorm:"-"`
	Expected     string `json:"expected" gorm:"type:varchar(64)"`
	Actual       string `json:"actual" gorm:"type:varchar(64)"`
	Reason       string `json:"reason" gorm:"type:varchar(200)"`
	OperatorId   int    `json:"operator_id"`
	OperatorName string `json:"operator_name,omitempty" gorm:"-"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint;index"`
}

// ResolveUsernamesByIds looks up usernames in one query for display and export.
func ResolveUsernamesByIds(ids []int) map[int]string {
	out := make(map[int]string)
	seen := make(map[int]struct{}, len(ids))
	unique := make([]int, 0, len(ids))
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		unique = append(unique, id)
	}
	if len(unique) == 0 || DB == nil {
		return out
	}
	var users []struct {
		Id       int
		Username string
	}
	if err := DB.Model(&User{}).Select("id, username").Where("id IN ?", unique).Find(&users).Error; err != nil {
		return out
	}
	for _, u := range users {
		out[u.Id] = u.Username
	}
	return out
}

// ResolveFinanceUserID resolves a user_id from an explicit id or username.
func ResolveFinanceUserID(userID int, username string) (int, error) {
	if userID > 0 {
		return userID, nil
	}
	name := strings.TrimSpace(username)
	if name == "" {
		return 0, nil
	}
	if parsed, err := strconv.Atoi(name); err == nil && parsed > 0 {
		return parsed, nil
	}
	var user User
	if err := DB.Select("id").Where("username = ?", name).First(&user).Error; err != nil {
		return 0, err
	}
	return user.Id, nil
}

func escapeFinanceLike(s string) string {
	r := strings.ReplaceAll(s, "!", "!!")
	r = strings.ReplaceAll(r, "%", "!%")
	r = strings.ReplaceAll(r, "_", "!_")
	return r
}

func findUserIDsByUsernameLike(keyword string) []int {
	kw := strings.TrimSpace(keyword)
	if kw == "" || DB == nil {
		return nil
	}
	var users []struct {
		Id int
	}
	pattern := "%" + escapeFinanceLike(kw) + "%"
	if err := DB.Model(&User{}).Select("id").Where("username LIKE ? ESCAPE '!'", pattern).Limit(200).Find(&users).Error; err != nil {
		return nil
	}
	ids := make([]int, 0, len(users))
	for _, u := range users {
		ids = append(ids, u.Id)
	}
	return ids
}

func applyFinanceFilter(db *gorm.DB, userID int, keyword string, includeUsernameCol bool) *gorm.DB {
	if userID > 0 {
		db = db.Where("user_id = ?", userID)
	}
	kw := strings.TrimSpace(keyword)
	if kw == "" {
		return db
	}
	likePattern := "%" + escapeFinanceLike(kw) + "%"
	if uid, err := strconv.Atoi(kw); err == nil && uid > 0 {
		return db.Where("(user_id = ? OR request_id LIKE ? ESCAPE '!')", uid, likePattern)
	}
	if includeUsernameCol {
		return db.Where("(username LIKE ? ESCAPE '!' OR request_id LIKE ? ESCAPE '!' OR model_name LIKE ? ESCAPE '!')", likePattern, likePattern, likePattern)
	}
	matchedUserIDs := findUserIDsByUsernameLike(kw)
	if len(matchedUserIDs) > 0 {
		return db.Where("(user_id IN ? OR request_id LIKE ? ESCAPE '!')", matchedUserIDs, likePattern)
	}
	return db.Where("request_id LIKE ? ESCAPE '!'", likePattern)
}

func listFinance(db *gorm.DB, dest any, userID int, keyword string, includeUsernameCol bool, offset, limit int) (int64, error) {
	db = applyFinanceFilter(db, userID, keyword, includeUsernameCol)
	var total int64
	if err := db.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return 0, err
	}
	err := db.Session(&gorm.Session{}).Order("id desc").Offset(offset).Limit(limit).Find(dest).Error
	return total, err
}

func ListFinanceLedger(userID int, keyword string, offset, limit int) ([]FinanceLedger, int64, error) {
	var rows []FinanceLedger
	total, err := listFinance(DB.Model(&FinanceLedger{}), &rows, userID, keyword, false, offset, limit)
	if err == nil && len(rows) > 0 {
		ids := make([]int, 0, len(rows)*2)
		for _, r := range rows {
			ids = append(ids, r.UserId, r.OperatorId)
		}
		names := ResolveUsernamesByIds(ids)
		for i := range rows {
			rows[i].Username = names[rows[i].UserId]
			rows[i].OperatorName = names[rows[i].OperatorId]
		}
	}
	return rows, total, err
}

func ListFinancePending(userID int, keyword string, offset, limit int) ([]FinancePending, int64, error) {
	var rows []FinancePending
	total, err := listFinance(DB.Model(&FinancePending{}), &rows, userID, keyword, false, offset, limit)
	if err == nil && len(rows) > 0 {
		ids := make([]int, 0, len(rows)*2)
		for _, r := range rows {
			ids = append(ids, r.UserId, r.OperatorId)
		}
		names := ResolveUsernamesByIds(ids)
		for i := range rows {
			rows[i].Username = names[rows[i].UserId]
			rows[i].OperatorName = names[rows[i].OperatorId]
		}
	}
	return rows, total, err
}

func ListFinanceDiff(userID int, keyword string, offset, limit int) ([]FinanceDiff, int64, error) {
	var rows []FinanceDiff
	total, err := listFinance(DB.Model(&FinanceDiff{}), &rows, userID, keyword, false, offset, limit)
	if err == nil && len(rows) > 0 {
		ids := make([]int, 0, len(rows)*2)
		for _, r := range rows {
			ids = append(ids, r.UserId, r.OperatorId)
		}
		names := ResolveUsernamesByIds(ids)
		for i := range rows {
			rows[i].Username = names[rows[i].UserId]
			rows[i].OperatorName = names[rows[i].OperatorId]
		}
	}
	return rows, total, err
}

func ListConsumeBills(userID int, keyword string, offset, limit int) ([]Log, int64, error) {
	var rows []Log
	total, err := listFinance(LOG_DB.Model(&Log{}).Where("type = ?", LogTypeConsume), &rows, userID, keyword, true, offset, limit)
	return rows, total, err
}
