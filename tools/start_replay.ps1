[CmdletBinding()]
param(
    [ValidateSet('Auto','Chrome','Edge')][string]$Browser='Auto'
)

$ErrorActionPreference='Stop'
$project=(Get-Item -LiteralPath (Join-Path $PSScriptRoot '..')).FullName

function Assert-LocalDirectory([string]$Path) {
    $dir=Get-Item -Force -LiteralPath $Path
    if (!$dir.PSIsContainer -or $dir.FullName -ne $Path -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "请使用本地普通目录。无法使用 $Path"
    }
}

function New-LocalDirectory([string]$Parent, [string]$Leaf) {
    $path=Join-Path $Parent $Leaf
    [IO.Directory]::CreateDirectory($path) | Out-Null
    Assert-LocalDirectory $path
    return $path
}

function Get-RailBrowser {
    $candidates=[ordered]@{ Chrome='Google\Chrome\Application\chrome.exe'; Edge='Microsoft\Edge\Application\msedge.exe' }
    foreach ($key in $candidates.Keys) {
        if ($Browser -ne 'Auto' -and $Browser -ne $key) { continue }
        foreach ($folder in @($env:ProgramW6432,$env:ProgramFiles,[Environment]::GetEnvironmentVariable('ProgramFiles(x86)'),$env:LOCALAPPDATA)) {
            if (!$folder) { continue }
            $exe=Join-Path $folder $candidates[$key]
            if (Test-Path -LiteralPath $exe -PathType Leaf) { return @{Name=$key; Path=$exe} }
        }
    }
    throw '没有找到 Chrome 或 Edge。请安装其中一个浏览器，或用常用浏览器打开 index.html。'
}

# Never follow junctions, and never include the profile or exports in this cleanup.
function Assert-NoLinks([string]$Path) {
    foreach ($child in (Get-ChildItem -LiteralPath $Path -Force)) {
        if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "临时目录中存在链接，已停止清理。$Path" }
        if ($child.PSIsContainer) { Assert-NoLinks $child.FullName }
    }
}

function Clear-Session([string]$Base) {
    $path=Join-Path $Base 'session'
    if (!(Test-Path -LiteralPath $path)) { return }
    Assert-LocalDirectory (Join-Path $project '.cache')
    Assert-LocalDirectory (Join-Path $project '.cache\runtime')
    Assert-LocalDirectory $Base
    Assert-LocalDirectory $path
    $marker=Join-Path $path '.railmap-session'
    if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($path)) -ne $Base -or
        !(Test-Path -LiteralPath $marker -PathType Leaf) -or [IO.File]::ReadAllText($marker) -ne 'railmap-1') {
        throw "该目录未标记为运行图缓存，已保留。$path"
    }
    Assert-NoLinks $path
    for ($attempt=0; $attempt -lt 8; $attempt++) {
        try {
            [IO.Directory]::Delete($path,$true)
            return
        } catch [IO.IOException] {
            if (!(Test-Path -LiteralPath $path)) { return }
            # If a browser process still holds a file, keep the ownership marker.
            [IO.File]::WriteAllText($marker,'railmap-1')
            if ($attempt -eq 7) { throw }
            Start-Sleep -Milliseconds 300
        }
    }
}

function Start-Railmap {
    $page=Join-Path $project 'index.html'
    if (!(Test-Path -LiteralPath $page -PathType Leaf)) { throw "找不到 $page" }
    if ([IO.Path]::GetPathRoot($project).TrimEnd('\') -eq $env:SystemDrive) {
        throw '请将运行图整个目录放到非系统盘，再使用独立启动。'
    }
    for ($part=Get-Item -LiteralPath $project; $null -ne $part; $part=$part.Parent) {
        Assert-LocalDirectory $part.FullName
    }
    $engine=Get-RailBrowser
    $storage=New-LocalDirectory $project '.railmap-local'
    $settings=New-LocalDirectory $storage $engine.Name
    $profile=New-LocalDirectory $settings 'profile'
    $cache=New-LocalDirectory $project '.cache'
    $runtime=New-LocalDirectory $cache 'runtime'
    $base=New-LocalDirectory $runtime $engine.Name
    $download=Join-Path $project '导出'
    $lock=Join-Path $settings 'running.lock'
    try {
        $guard=[IO.File]::Open($lock,'OpenOrCreate','ReadWrite','None')
    } catch [IO.IOException] {
        throw '运行图已打开，或正在关闭。请先关闭本次运行图窗口。'
    }
    try {
        if (Test-Path -LiteralPath (Join-Path $base 'session')) {
            # The parent may have been terminated without its application window.
            $name=[IO.Path]::GetFileName($engine.Path)
            $active=Get-CimInstance Win32_Process -Filter "Name='$name'" |
                Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($profile,[StringComparison]::OrdinalIgnoreCase) -ge 0 }
            if ($active) { throw '请先关闭上次打开的运行图窗口。' }
            Clear-Session $base
        }
        $default=New-LocalDirectory $profile 'Default'
        $prefs=Join-Path $default 'Preferences'
        if (!(Test-Path -LiteralPath $prefs)) {
            $first=@{background_mode=@{enabled=$false};download=@{default_directory=$download;prompt_for_download=$false}}
            [IO.File]::WriteAllText($prefs,($first | ConvertTo-Json -Depth 3 -Compress))
        }
        $session=New-LocalDirectory $base 'session'
        [IO.File]::WriteAllText((Join-Path $session '.railmap-session'),'railmap-1')
        try {
            $start=New-Object System.Diagnostics.ProcessStartInfo
            $start.FileName=$engine.Path
            $start.UseShellExecute=$false
            $start.WorkingDirectory=$project
            foreach ($key in 'TEMP','TMP','TMPDIR','XDG_CACHE_HOME','LOCALAPPDATA','APPDATA') {
                $start.EnvironmentVariables[$key]=New-LocalDirectory $session $key
            }
            $flags=@("--user-data-dir=$profile","--disk-cache-dir=$session\HttpCache",
                     "--crash-dumps-dir=$session\CrashDumps",'--no-first-run','--no-default-browser-check',
                     '--disable-background-mode','--disable-background-networking','--disable-component-update','--disable-sync',
                     '--disable-extensions','--disable-gpu-shader-disk-cache','--disable-crash-reporter')
            $url=([uri]$page).AbsoluteUri
            $flags+="--app=$url"
            $start.Arguments=($flags | ForEach-Object { '"' + $_ + '"' }) -join ' '
            $child=[Diagnostics.Process]::Start($start)
            try {
                $child.WaitForExit()
                if ($child.ExitCode -ne 0) { throw "浏览器退出代码 $($child.ExitCode)" }
            } finally { $child.Dispose() }
        } finally { Clear-Session $base }
    } finally { $guard.Dispose() }
}

try { Start-Railmap }
catch {
    $popup=New-Object -ComObject WScript.Shell
    $null=$popup.Popup($_.Exception.Message,0,'运行图',48)
    exit 1
}
