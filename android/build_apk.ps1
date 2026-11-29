# Build Atlas Maps Android Debug APK
$ErrorActionPreference = "Stop"

if (-not $env:JAVA_HOME) {
  $jdk = Get-ChildItem "$env:LOCALAPPDATA\Java\jdk-*" -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending |
    Select-Object -First 1 -ExpandProperty FullName
  if (-not $jdk) {
    throw "JDK 17+ not found under $env:LOCALAPPDATA\Java. Set `$env:JAVA_HOME and retry."
  }
  $env:JAVA_HOME = $jdk
}

if (-not $env:ANDROID_HOME) {
  $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
}
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:Path = "$env:JAVA_HOME\bin;$env:Path"

$root = Split-Path -Parent $PSScriptRoot
Copy-Item -Path "$root\static\*" -Destination "$PSScriptRoot\app\src\main\assets\static" -Recurse -Force

Push-Location $PSScriptRoot
try {
  .\gradlew.bat assembleDebug --no-daemon
} finally {
  Pop-Location
}
