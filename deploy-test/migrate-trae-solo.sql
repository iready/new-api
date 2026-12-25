UPDATE newapiprod.upstream_accounts
SET credential = CAST(JSON_SET(credential, '$.headers', JSON_OBJECT(
  'X-App-Id','6eefa01c-1036-4c7e-9ca5-d891f63bfcd8',
  'X-App-Version','default',
  'x-plugin-channel','icube-ai',
  'x-ide-token', JSON_UNQUOTE(JSON_EXTRACT(credential,'$.data.token')),
  'X-Ide-Token', JSON_UNQUOTE(JSON_EXTRACT(credential,'$.data.token')),
  'X-Cloudide-Token', JSON_UNQUOTE(JSON_EXTRACT(credential,'$.data.token')),
  'Authorization', CONCAT('Cloud-IDE-JWT ', JSON_UNQUOTE(JSON_EXTRACT(credential,'$.data.token'))),
  'X-Uid', account_id,
  'Accept','application/json',
  'User-Agent','Trae/0.1.52',
  'X-Ide-Version','0.1.52',
  'X-Ide-Version-Code','20260811',
  'X-App-Version-Code','20260811',
  'X-Ide-Version-Type','stable',
  'Request-Traffic-Type','prod',
  'X-Device-Cpu','Intel',
  'X-Device-Id', JSON_UNQUOTE(JSON_EXTRACT(credential,'$.data.device_id')),
  'X-Machine-Id', JSON_UNQUOTE(JSON_EXTRACT(credential,'$.data.machine_id')),
  'X-Device-Brand','PC',
  'X-Device-Type','windows',
  'X-Os-Version','windows'
)) AS CHAR)
WHERE plugin='trae';
