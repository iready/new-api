$ErrorActionPreference = 'Stop'
$keyPath = "$env:TEMP\solokey.txt"
if (-not (Test-Path $keyPath)) { "no probe token"; exit 1 }
$key = (Get-Content $keyPath -Raw).Trim()
$headers = @{ Authorization = "Bearer $key"; "Content-Type" = "application/json" }

# A conversation that already completed one tool call, then asks about its result.
$body = @{
    model      = 'deepseek-v4.1-flash'
    stream     = $false
    max_tokens = 200
    tools      = @(
        @{
            type     = 'function'
            function = @{
                name        = 'run_shell'
                description = 'Run a shell command'
                parameters  = @{
                    type       = 'object'
                    properties = @{ command = @{ type = 'string' } }
                    required   = @('command')
                }
            }
        }
    )
    messages   = @(
        @{ role = 'user'; content = 'List files in /tmp using the tool.' }
        @{
            role       = 'assistant'
            content    = ''
            tool_calls = @(
                @{
                    id       = 'call_probe_1'
                    type     = 'function'
                    function = @{ name = 'run_shell'; arguments = '{"command":"ls /tmp"}' }
                }
            )
        }
        @{ role = 'tool'; tool_call_id = 'call_probe_1'; name = 'run_shell'; content = "apple.txt`nbanana.txt`ncherry.txt" }
        @{ role = 'user'; content = 'How many files, and which was second? One short sentence.' }
    )
} | ConvertTo-Json -Depth 10 -Compress

$path = "$env:TEMP\historybody.json"
[IO.File]::WriteAllText($path, $body)

try {
    $response = Invoke-WebRequest -Uri 'http://127.0.0.1:3001/v1/chat/completions' `
        -Method Post -Headers $headers -InFile $path -TimeoutSec 180 -UseBasicParsing
    $json = $response.Content | ConvertFrom-Json
    $choice = $json.choices[0]
    "HTTP $($response.StatusCode)"
    "finish=$($choice.finish_reason)"
    "content=[$($choice.message.content)]"
    $content = [string]$choice.message.content
    $leaked = $content.Contains('[assistant') -or $content.Contains('FunctionCallBegin')
    "text leak: $(if ($leaked) { 'PRESENT' } else { 'NONE' })"
    if ($choice.message.tool_calls) { "tool_calls=" + ($choice.message.tool_calls | ConvertTo-Json -Depth 6 -Compress) }
} catch {
    "FAILED $([int]$_.Exception.Response.StatusCode)"
    try {
        $stream = $_.Exception.Response.GetResponseStream()
        (New-Object IO.StreamReader($stream)).ReadToEnd().Substring(0, 300)
    } catch { }
}
