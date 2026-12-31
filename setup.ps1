# Creates .env with fresh secrets. Does nothing if .env already exists.
Set-Location $PSScriptRoot
if (Test-Path .env) { Write-Host ".env already exists; leaving it alone"; exit }
function New-Secret {
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    -join ($bytes | ForEach-Object { $_.ToString("x2") })
}
$text = [IO.File]::ReadAllText("$PSScriptRoot/.env.example")
$text = $text -replace "(?m)^INTERNAL_SECRET=", "INTERNAL_SECRET=$(New-Secret)"
$text = $text -replace "(?m)^POSTGRES_PASSWORD=", "POSTGRES_PASSWORD=$(New-Secret)"
[IO.File]::WriteAllText("$PSScriptRoot/.env", $text)
Write-Host "Created .env. Add your AI_API_KEY there, then run: docker compose up --build"
