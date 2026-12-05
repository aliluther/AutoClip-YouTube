param(
    [int]$Port = 8765
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$MainSiteDir = Join-Path $ProjectRoot "public"
$ClipsDir = Join-Path $ProjectRoot "clips"
$ToolsDir = Join-Path $ProjectRoot "tools"
$DataDir = Join-Path $ProjectRoot "data"
$DbFile = Join-Path $DataDir "database.json"
$ConfigFile = Join-Path $DataDir "config.json"

if (-not (Test-Path $ClipsDir)) { New-Item -ItemType Directory -Path $ClipsDir | Out-Null }
if (-not (Test-Path $ToolsDir)) { New-Item -ItemType Directory -Path $ToolsDir | Out-Null }
if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Path $DataDir | Out-Null }

Add-Type -AssemblyName System.Net.Http
Add-Type -AssemblyName System.Web

$script:ToolCache = @{}

function Find-Tool {
    param([string]$Name)
    if ($script:ToolCache.ContainsKey($Name) -and (Test-Path $script:ToolCache[$Name])) {
        return $script:ToolCache[$Name]
    }

    # 1. Local tools folder inside project
    $localExe = Join-Path $ToolsDir "$Name.exe"
    if (Test-Path $localExe) {
        $script:ToolCache[$Name] = $localExe
        return $localExe
    }

    # 2. Refresh PATH from Registry (picks up newly installed WinGet tools without reboot)
    try {
        $uPath = [Environment]::GetEnvironmentVariable("Path", "User")
        $mPath = [Environment]::GetEnvironmentVariable("Path", "Machine")
        $combined = ($mPath, $uPath) -join ";"
        if ($combined) { $env:PATH = $combined }
    } catch {}

    $cmd = Get-Command $Name -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) {
        $script:ToolCache[$Name] = $cmd.Source
        return $cmd.Source
    }

    # 3. Direct common binary locations (WinGet Links, Scoop, Chocolatey)
    $directCandidates = @(
        (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links\$Name.exe"),
        (Join-Path $env:USERPROFILE "scoop\shims\$Name.exe"),
        "C:\ProgramData\chocolatey\bin\$Name.exe"
    )
    foreach ($p in $directCandidates) {
        if ($p -and (Test-Path $p)) {
            $script:ToolCache[$Name] = $p
            return $p
        }
    }

    # 4. Search inside WinGet Packages (where Gyan.FFmpeg and yt-dlp.yt-dlp extract binaries)
    $wingetPkgDir = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
    if (Test-Path $wingetPkgDir) {
        $found = Get-ChildItem -Path $wingetPkgDir -Recurse -Filter "$Name.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) {
            $script:ToolCache[$Name] = $found.FullName
            return $found.FullName
        }
    }

    return $null
}

function Extract-YouTubeId {
    param([string]$InputUrl)
    if ([string]::IsNullOrWhiteSpace($InputUrl)) { return $null }
    $trimmed = $InputUrl.Trim()
    if ($trimmed -match '^[a-zA-Z0-9_-]{11}$') { return $trimmed }
    $patterns = @(
        '(?:youtube\.com\/watch\?.*v=)([a-zA-Z0-9_-]{11})',
        '(?:youtu\.be\/)([a-zA-Z0-9_-]{11})',
        '(?:youtube\.com\/live\/)([a-zA-Z0-9_-]{11})',
        '(?:youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})',
        '(?:youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})'
    )
    foreach ($p in $patterns) {
        if ($trimmed -match $p) { return $Matches[1] }
    }
    return $null
}

function Extract-JsonObjectAt {
    param(
        [string]$Text,
        [string]$Anchor
    )
    $idx = $Text.IndexOf($Anchor)
    if ($idx -lt 0) { return $null }
    $start = $Text.IndexOf('{', $idx)
    if ($start -lt 0) { return $null }

    $depth = 0
    $inString = $false
    $escaped = $false
    $len = $Text.Length

    for ($i = $start; $i -lt $len; $i++) {
        $ch = $Text[$i]
        if ($inString) {
            if ($escaped) {
                $escaped = $false
            } elseif ($ch -eq '\') {
                $escaped = $true
            } elseif ($ch -eq '"') {
                $inString = $false
            }
        } else {
            if ($ch -eq '"') {
                $inString = $true
            } elseif ($ch -eq '{') {
                $depth++
            } elseif ($ch -eq '}') {
                $depth--
                if ($depth -eq 0) {
                    return $Text.Substring($start, ($i - $start + 1))
                }
            }
        }
    }
    return $null
}

function Format-TimeLabel {
    param([double]$Seconds)
    $s = [Math]::Max(0, [int][Math]::Floor($Seconds))
    $h = [Math]::Floor($s / 3600)
    $m = [Math]::Floor(($s % 3600) / 60)
    $sec = $s % 60
    if ($h -gt 0) {
        return "{0}:{1:D2}:{2:D2}" -f [int]$h, [int]$m, [int]$sec
    }
    return "{0:D2}:{1:D2}" -f [int]$m, [int]$sec
}

function Build-ClipsFromHeatmap {
    param(
        $Heatmap,
        $Chapters,
        [int]$DurationSeconds,
        [int]$TargetDuration,
        [int]$MaxClips,
        [string]$Sensitivity
    )

    if ($DurationSeconds -le 0) { $DurationSeconds = 600 }
    if ($MaxClips -lt 1) { $MaxClips = 5 }
    if ($MaxClips -gt 36) { $MaxClips = 36 }

    $outHeatmap = @($Heatmap)

    # Determine sensitivity threshold
    $threshold = 0.45
    if ($Sensitivity -eq "high") { $threshold = 0.25 }
    elseif ($Sensitivity -eq "low") { $threshold = 0.65 }

    $clips = New-Object System.Collections.ArrayList
    $sourceMethod = "heatmap"

    if ($Heatmap -and $Heatmap.Count -ge 5) {
        # Find local maxima and high intensity segments
        $candidates = New-Object System.Collections.ArrayList
        for ($i = 0; $i -lt $Heatmap.Count; $i++) {
            $curr = $Heatmap[$i]
            $score = [double]$curr.intensity
            $prevScore = if ($i -gt 0) { [double]$Heatmap[$i - 1].intensity } else { 0.0 }
            $nextScore = if ($i -lt ($Heatmap.Count - 1)) { [double]$Heatmap[$i + 1].intensity } else { 0.0 }

            $isLocalPeak = ($score -ge $prevScore) -and ($score -ge $nextScore) -and ($score -ge $threshold)
            if ($isLocalPeak) {
                # Estimate natural peak width around i for Auto duration (TargetDuration == 0)
                $left = $i
                while ($left -gt 0 -and [double]$Heatmap[$left - 1].intensity -ge ($score * 0.55)) { $left-- }
                $right = $i
                while ($right -lt ($Heatmap.Count - 1) -and [double]$Heatmap[$right + 1].intensity -ge ($score * 0.55)) { $right++ }

                $naturalStart = [double]$Heatmap[$left].startSec
                $naturalEnd = [double]$Heatmap[$right].startSec + [double]$Heatmap[$right].durationSec
                $naturalWidth = $naturalEnd - $naturalStart

                [void]$candidates.Add([PSCustomObject]@{
                    peakTime     = [double]$curr.startSec + ([double]$curr.durationSec / 2.0)
                    intensity    = $score
                    naturalStart = $naturalStart
                    naturalWidth = $naturalWidth
                })
            }
        }

        # If threshold was too strict and found fewer than 3, take top points anyway
        if ($candidates.Count -lt 3) {
            $sortedAll = $Heatmap | Sort-Object -Property intensity -Descending
            foreach ($pt in $sortedAll) {
                if ($candidates.Count -ge ($MaxClips * 3)) { break }
                [void]$candidates.Add([PSCustomObject]@{
                    peakTime     = [double]$pt.startSec + ([double]$pt.durationSec / 2.0)
                    intensity    = [double]$pt.intensity
                    naturalStart = [double]$pt.startSec
                    naturalWidth = [Math]::Max(20.0, [double]$pt.durationSec * 2.5)
                })
            }
        }

        $sortedCandidates = $candidates | Sort-Object -Property intensity -Descending
        $chosen = New-Object System.Collections.ArrayList

        foreach ($cand in $sortedCandidates) {
            if ($chosen.Count -ge $MaxClips) { break }

            # Compute clip length based on TargetDuration (0 = auto 15-60s, custom up to 180s)
            if ($TargetDuration -le 0) {
                $clipLen = [Math]::Round([Math]::Min(60.0, [Math]::Max(15.0, $cand.naturalWidth + 8.0)))
            } else {
                $clipLen = [Math]::Min(180, [Math]::Max(1, $TargetDuration))
            }

            if ($clipLen -gt $DurationSeconds) { $clipLen = $DurationSeconds }

            # Place clip slightly before the peak so viewer gets the buildup (35% before peak, 65% after)
            $startSec = [Math]::Floor($cand.peakTime - ($clipLen * 0.35))
            if ($startSec -lt 0) { $startSec = 0 }
            $endSec = $startSec + $clipLen
            if ($endSec -gt $DurationSeconds) {
                $endSec = $DurationSeconds
                $startSec = [Math]::Max(0, $endSec - $clipLen)
            }

            # Non-maximum suppression: avoid overlapping existing clips
            $overlaps = $false
            foreach ($existing in $chosen) {
                $overlapStart = [Math]::Max($startSec, $existing.start)
                $overlapEnd = [Math]::Min($endSec, $existing.end)
                if (($overlapEnd - $overlapStart) -gt ([Math]::Min($clipLen, $existing.duration) * 0.25)) {
                    $overlaps = $true
                    break
                }
            }
            if ($overlaps) { continue }

            $hypeScore = [int][Math]::Min(99, [Math]::Max(55, [Math]::Round(55 + ($cand.intensity * 44))))
            $reason = if ($cand.intensity -ge 0.85) { "Puncak Replay Tertinggi (Viral Moment)" }
                      elseif ($cand.intensity -ge 0.65) { "Lonjakan Penonton Kuat (Momen Seru)" }
                      else { "Momen Menarik Banyak Diputar Ulang" }

        # Check if falls inside a chapter
        $chapterTitle = $null
        if ($Chapters -and $Chapters.Count -gt 0) {
            foreach ($ch in $Chapters) {
                if ($cand.peakTime -ge $ch.startSec) { $chapterTitle = $ch.title }
            }
        }

        [void]$chosen.Add([PSCustomObject]@{
            id          = "clip_" + ($chosen.Count + 1)
            rank        = $chosen.Count + 1
            title       = if ($chapterTitle) { "$chapterTitle - Momen #" + ($chosen.Count + 1) } else { "Momen Seru #" + ($chosen.Count + 1) + " (" + (Format-TimeLabel $startSec) + ")" }
            start       = [int]$startSec
            end         = [int]$endSec
            duration    = [int]($endSec - $startSec)
            peakTime    = [int][Math]::Round($cand.peakTime)
            score       = $hypeScore
            intensity   = [Math]::Round($cand.intensity, 3)
            category    = if ($cand.PSObject.Properties.Name -contains "category" -and $cand.category) { [string]$cand.category } else { "viral" }
            badgeLabel  = if ($cand.PSObject.Properties.Name -contains "badgeLabel" -and $cand.badgeLabel) { [string]$cand.badgeLabel } else { "🔥 Momen Seru" }
            reason      = if ($cand.PSObject.Properties.Name -contains "reason" -and $cand.reason) { [string]$cand.reason } else { $reason }
            source      = if ($cand.PSObject.Properties.Name -contains "source" -and $cand.source) { [string]$cand.source } else { "YouTube Most Replayed" }
        })
        }
        $clips = $chosen
    } elseif ($Chapters -and $Chapters.Count -gt 0) {
        $sourceMethod = "chapters"
        $count = [Math]::Min($MaxClips, $Chapters.Count)
        for ($i = 0; $i -lt $count; $i++) {
            $ch = $Chapters[$i]
            $clipLen = if ($TargetDuration -le 0) { 30 } else { [Math]::Min(180, [Math]::Max(1, $TargetDuration)) }
            $startSec = [int]$ch.startSec
            $endSec = [Math]::Min($DurationSeconds, $startSec + $clipLen)
            if ($endSec -le $startSec) { continue }
            [void]$clips.Add([PSCustomObject]@{
                id        = "clip_" + ($clips.Count + 1)
                rank      = $clips.Count + 1
                title     = $ch.title
                start     = $startSec
                end       = $endSec
                duration  = [int]($endSec - $startSec)
                peakTime  = [int]($startSec + (($endSec - $startSec) / 2))
                score     = [Math]::Max(70, 92 - ($i * 4))
                intensity = [Math]::Round([Math]::Max(0.5, 0.9 - ($i * 0.08)), 3)
                reason    = "Highlight Chapter YouTube"
                source    = "YouTube Chapters"
            })
        }
    } else {
        # Fallback smart pacing across stream/video when YouTube hasn't generated Most Replayed data yet
        $sourceMethod = "smart_pacing"
        $clipLen = if ($TargetDuration -le 0) { 30 } else { [Math]::Min(180, [Math]::Max(1, $TargetDuration)) }
        if ($clipLen -gt $DurationSeconds) { $clipLen = $DurationSeconds }

        $usableStart = [Math]::Min(15, [Math]::Floor($DurationSeconds * 0.05))
        $usableEnd = [Math]::Max($usableStart + $clipLen, $DurationSeconds - 10)
        $span = [Math]::Max(1, $usableEnd - $usableStart - $clipLen)
        $count = [Math]::Min($MaxClips, [Math]::Max(1, [int][Math]::Floor($DurationSeconds / [Math]::Max(15, $clipLen))))

        # Build synthetic heatmap curve so UI timeline still looks clear and explains mode
        $synthHeatmap = New-Object System.Collections.ArrayList
        $bins = 60
        $binDur = $DurationSeconds / $bins
        for ($b = 0; $b -lt $bins; $b++) {
            $t = $b * $binDur
            $val = 0.22 + (0.18 * [Math]::Abs([Math]::Sin($b * 0.45)))
            [void]$synthHeatmap.Add([PSCustomObject]@{
                startSec    = [Math]::Round($t, 1)
                durationSec = [Math]::Round($binDur, 1)
                intensity   = [Math]::Round($val, 3)
            })
        }

        for ($i = 0; $i -lt $count; $i++) {
            $ratio = if ($count -eq 1) { 0.25 } else { $i / ($count - 1.0) }
            $startSec = [int][Math]::Floor($usableStart + ($span * $ratio))
            $endSec = [Math]::Min($DurationSeconds, $startSec + $clipLen)
            $binIdx = [Math]::Min($bins - 1, [Math]::Max(0, [int][Math]::Floor(($startSec / [Math]::Max(1, $DurationSeconds)) * $bins)))
            $synthHeatmap[$binIdx].intensity = [Math]::Round(0.88 - ($i * 0.04), 3)

            [void]$clips.Add([PSCustomObject]@{
                id        = "clip_" + ($i + 1)
                rank      = $i + 1
                title     = "Highlight Segmen #" + ($i + 1) + " (" + (Format-TimeLabel $startSec) + ")"
                start     = $startSec
                end       = $endSec
                duration  = [int]($endSec - $startSec)
                peakTime  = [int]($startSec + (($endSec - $startSec) / 2))
                score     = [Math]::Max(68, 86 - ($i * 3))
                intensity = $synthHeatmap[$binIdx].intensity
                reason    = "Auto Segmen (Video belum memiliki data Most Replayed dari YouTube)"
                source    = "Smart Pacing"
            })
        }
        $outHeatmap = @($synthHeatmap)
    }

    return @{
        clips        = @($clips)
        heatmap      = @($outHeatmap)
        sourceMethod = $sourceMethod
    }
}

function Get-DeepTalkFromTranscript {
    param(
        [string]$Html,
        $Chapters,
        $Heatmap,
        [int]$DurationSeconds,
        [int]$TargetDuration
    )
    $clipLen = if ($TargetDuration -le 0) { 40 } else { [Math]::Min(180, [Math]::Max(15, $TargetDuration)) }
    if ($clipLen -gt $DurationSeconds) { $clipLen = $DurationSeconds }

    $bestStart = -1
    $bestScore = -1.0
    $bestReason = ""
    $bestTitle = "Obrolan Dalam & Serius (Deep Talk)"

    # 1. Try YouTube captions (timedtext json3) for genuine deep-talk / why-how / vulnerability analysis
    try {
        if ($Html -match '"captionTracks"\s*:\s*\[([^\]]+)\]') {
            $tracksRaw = $Matches[1]
            $urlMatches = [regex]::Matches($tracksRaw, '"baseUrl"\s*:\s*"([^"]+)"')
            if ($urlMatches.Count -gt 0) {
                $capUrl = ($urlMatches[0].Groups[1].Value -replace '\\u0026', '&')
                foreach ($um in $urlMatches) {
                    $uCand = ($um.Groups[1].Value -replace '\\u0026', '&')
                    if ($uCand -match 'lang=id') { $capUrl = $uCand; break }
                }
                if ($capUrl -notmatch 'fmt=') { $capUrl += "&fmt=json3" }

                $hc = New-Object System.Net.Http.HttpClient
                $hc.Timeout = [TimeSpan]::FromSeconds(10)
                $hc.DefaultRequestHeaders.Add("User-Agent", "Mozilla/5.0")
                $capJson = $hc.GetStringAsync($capUrl).GetAwaiter().GetResult()
                $hc.Dispose()

                if ($capJson) {
                    $capObj = $capJson | ConvertFrom-Json
                    if ($capObj -and $capObj.events) {
                        $utterances = New-Object System.Collections.ArrayList
                        foreach ($ev in $capObj.events) {
                            if (-not $ev.segs) { continue }
                            $tSec = ([double]($ev.tStartMs)) / 1000.0
                            $txt = (($ev.segs | ForEach-Object { $_.utf8 }) -join "") -replace '\s+', ' '
                            $txt = $txt.Trim()
                            if ($txt) {
                                [void]$utterances.Add([PSCustomObject]@{ t = $tSec; text = $txt })
                            }
                        }

                        if ($utterances.Count -ge 4) {
                            $step = [Math]::Max(8, [Math]::Floor($clipLen / 2))
                            for ($winStart = 0; $winStart -le [Math]::Max(0, $DurationSeconds - $clipLen); $winStart += $step) {
                                $winEnd = $winStart + $clipLen
                                $winUtts = @($utterances | Where-Object { $_.t -ge $winStart -and $_.t -le $winEnd })
                                if ($winUtts.Count -lt 3) { continue }
                                $joined = (($winUtts | ForEach-Object { $_.text }) -join " ").ToLower()

                                $score = 0.0
                                $whyHits = ([regex]::Matches($joined, '\b(mengapa|kenapa|bagaimana|gimana|alasan|makna|arti|sebenernya|sebenarnya|menurut|why|how|meaning|because)\b')).Count
                                $vulnHits = ([regex]::Matches($joined, '\b(jujur|takut|ragu|trauma|luka|kecewa|kesepian|sendiri|sendirian|menyesal|nyesel|sedih|nangis|lelah|capek|overthinking|batin|perasaan|honest|lonely|afraid|scared|regret)\b')).Count
                                $lifeHits = ([regex]::Matches($joined, '\b(karier|kerja|masa depan|keuangan|uang|komitmen|hubungan|pasangan|keluarga|orang tua|hidup|bahagia|filosofi|prinsip|sadar|refleksi|tujuan|career|future|life|relationship|purpose)\b')).Count

                                # Reflective sustained speech bonus (word count balanced cleanly, avoiding pure gibberish)
                                $words = ($joined -split '\s+').Count
                                $paceBonus = if ($words -ge 30 -and $words -le 180) { 1.5 } else { 0.3 }
                                $score = ($whyHits * 3.0) + ($vulnHits * 4.5) + ($lifeHits * 3.8) + $paceBonus

                                if ($score -gt $bestScore) {
                                    $bestScore = $score
                                    $bestStart = [int]$winStart
                                    if ($vulnHits -gt 0) {
                                        $bestReason = "Deep Talk: berbagi perasaan jujur & kerentanan emosional"
                                    } elseif ($lifeHits -gt 0) {
                                        $bestReason = "Obrolan Serius: membahas makna hidup, karier, atau keputusan penting"
                                    } else {
                                        $bestReason = "Obrolan Dalam: menggali 'mengapa' & refleksi sudut pandang"
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    } catch {}

    # 2. Fallback: Chapter titles matching serious / deep-talk topics
    if ($bestStart -lt 0 -and $Chapters -and $Chapters.Count -gt 0) {
        foreach ($ch in $Chapters) {
            $ct = ([string]$ch.title).ToLower()
            if ($ct -match 'mengapa|kenapa|jujur|serius|deep|curhat|hidup|trauma|pesan|cerita|perjalanan|makna|karier|keluarga|mental|why|story|truth|life') {
                $bestStart = [int][Math]::Max(0, [Math]::Min($DurationSeconds - $clipLen, $ch.startSec))
                $bestScore = 5.0
                $bestTitle = "Deep Talk: $($ch.title)"
                $bestReason = "Obrolan Serius & Dalam — topik mendalam ($($ch.title))"
                break
            }
        }
    }

    # 3. Fallback: Steady sustained conversation plateau in Most Replayed Heatmap (not sharp loud jump peak)
    if ($bestStart -lt 0 -and $Heatmap -and $Heatmap.Count -ge 6) {
        $bestPlateau = -1.0
        for ($i = 1; $i -lt ($Heatmap.Count - 2); $i++) {
            $a = [double]$Heatmap[$i - 1].intensity
            $b = [double]$Heatmap[$i].intensity
            $c = [double]$Heatmap[$i + 1].intensity
            $avg = ($a + $b + $c) / 3.0
            $spread = [Math]::Max([Math]::Abs($a - $b), [Math]::Abs($b - $c))
            # High sustained engagement with low volatility = attentive deep conversation!
            $plateauScore = $avg * 2.0 - ($spread * 0.8)
            if ($avg -ge 0.35 -and $plateauScore -gt $bestPlateau) {
                $bestPlateau = $plateauScore
                $mid = [double]$Heatmap[$i].startSec
                $bestStart = [int][Math]::Max(0, [Math]::Min($DurationSeconds - $clipLen, $mid - ($clipLen * 0.25)))
                $bestReason = "Momen Intens / Obrolan Fokus (retensi penonton stabil & dalam)"
            }
        }
    }

    # 4. Last fallback: pick calm middle-late reflective section (~62% into video)
    if ($bestStart -lt 0) {
        $bestStart = [int][Math]::Max(0, [Math]::Min($DurationSeconds - $clipLen, [Math]::Floor($DurationSeconds * 0.62)))
        $bestReason = "Segmen Obrolan Mendalam / Refleksi (fase obrolan serius)"
    }

    $endSec = [int][Math]::Min($DurationSeconds, $bestStart + $clipLen)
    return [PSCustomObject]@{
        start      = $bestStart
        end        = $endSec
        duration   = ($endSec - $bestStart)
        peakTime   = [int]($bestStart + (($endSec - $bestStart) / 2))
        title      = $bestTitle
        reason     = $bestReason
        score      = 91
        intensity  = 0.86
        category   = "deep_talk"
        badgeLabel = "🎭 Deep Talk / Obrolan Serius"
        source     = "Deep Talk AI"
    }
}

function Analyze-YouTubeVideo {
    param(
        [string]$VideoUrl,
        [int]$TargetDuration = 30,
        [int]$MaxClips = 6,
        [string]$Sensitivity = "medium"
    )

    $videoId = Extract-YouTubeId $VideoUrl
    if (-not $videoId) {
        throw "URL YouTube tidak valid. Masukkan link YouTube video, live stream, atau Shorts."
    }

    $watchUrl = "https://www.youtube.com/watch?v=$videoId&hl=en"
    $handler = New-Object System.Net.Http.HttpClientHandler
    $handler.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
    $client = New-Object System.Net.Http.HttpClient($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(25)
    $client.DefaultRequestHeaders.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
    $client.DefaultRequestHeaders.Add("Accept-Language", "en-US,en;q=0.9")
    $client.DefaultRequestHeaders.Add("Cookie", "CONSENT=YES+cb.20230501-14-p0.en+FX+999; SOCS=CAI")

    $html = ""
    try {
        $resp = $client.GetAsync($watchUrl).GetAwaiter().GetResult()
        $html = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    } finally {
        $client.Dispose()
    }

    # Parse videoDetails
    $title = "YouTube Video ($videoId)"
    $author = "Unknown Channel"
    $durationSec = 0
    $viewCount = ""
    $isLive = $false
    $thumbnail = "https://i.ytimg.com/vi/$videoId/hqdefault.jpg"

    $vdJson = Extract-JsonObjectAt -Text $html -Anchor '"videoDetails":{'
    if ($vdJson) {
        try {
            $vd = $vdJson | ConvertFrom-Json
            if ($vd.title) { $title = $vd.title }
            if ($vd.author) { $author = $vd.author }
            if ($vd.lengthSeconds) { $durationSec = [int]$vd.lengthSeconds }
            if ($vd.viewCount) { $viewCount = $vd.viewCount }
            if ($vd.isLive) { $isLive = [bool]$vd.isLive }
        } catch {
            # Fallback regex below
        }
    }

    if ($durationSec -le 0 -and $html -match '"lengthSeconds":"(\d+)"') {
        $durationSec = [int]$Matches[1]
    }
    if ($title -eq "YouTube Video ($videoId)" -and $html -match '<title>(.+?) - YouTube</title>') {
        $title = [System.Net.WebUtility]::HtmlDecode($Matches[1])
    }

    # Extract real YouTube Most Replayed Heatmap (Format A: heatMarkerRenderer)
    $heatmap = New-Object System.Collections.ArrayList
    $rxA = [regex]'"heatMarkerRenderer"\s*:\s*\{\s*"timeRangeStartMillis"\s*:\s*"?(\d+)"?\s*,\s*"markerDurationMillis"\s*:\s*"?(\d+)"?\s*,\s*"heatMarkerIntensityScoreNormalized"\s*:\s*([0-9.eE+-]+)'
    $matchesA = $rxA.Matches($html)
    foreach ($m in $matchesA) {
        [void]$heatmap.Add([PSCustomObject]@{
            startSec    = [Math]::Round(([double]$m.Groups[1].Value / 1000.0), 2)
            durationSec = [Math]::Round(([double]$m.Groups[2].Value / 1000.0), 2)
            intensity   = [Math]::Round([double]$m.Groups[3].Value, 4)
        })
    }

    # Format B: macroMarkersListEntity / markersList (quoted or unquoted millis)
    if ($heatmap.Count -eq 0) {
        $rxB = [regex]'"startMillis"\s*:\s*"?(\d+)"?\s*,\s*"durationMillis"\s*:\s*"?(\d+)"?\s*,\s*"intensityScoreNormalized"\s*:\s*([0-9.eE+-]+)'
        $matchesB = $rxB.Matches($html)
        foreach ($m in $matchesB) {
            [void]$heatmap.Add([PSCustomObject]@{
                startSec    = [Math]::Round(([double]$m.Groups[1].Value / 1000.0), 2)
                durationSec = [Math]::Round(([double]$m.Groups[2].Value / 1000.0), 2)
                intensity   = [Math]::Round([double]$m.Groups[3].Value, 4)
            })
        }
    }

    # Deduplicate heatmap entries by startSec
    if ($heatmap.Count -gt 0) {
        $seen = @{}
        $dedup = New-Object System.Collections.ArrayList
        foreach ($pt in ($heatmap | Sort-Object -Property startSec)) {
            $k = [string]$pt.startSec
            if (-not $seen.ContainsKey($k)) {
                $seen[$k] = $true
                [void]$dedup.Add($pt)
            }
        }
        $heatmap = $dedup
    }

    # Extract Chapters
    $chapters = New-Object System.Collections.ArrayList
    $rxCh = [regex]'"chapterRenderer"\s*:\s*\{\s*"title"\s*:\s*\{\s*"simpleText"\s*:\s*"([^"]+)"\s*\}\s*,\s*"timeRangeStartMillis"\s*:\s*(\d+)'
    $matchesCh = $rxCh.Matches($html)
    $seenCh = @{}
    foreach ($m in $matchesCh) {
        $st = [Math]::Round(([double]$m.Groups[2].Value / 1000.0), 1)
        if (-not $seenCh.ContainsKey($st)) {
            $seenCh[$st] = $true
            [void]$chapters.Add([PSCustomObject]@{
                title    = $m.Groups[1].Value
                startSec = $st
            })
        }
    }

    # If duration still 0, infer from last heatmap point
    if ($durationSec -le 0 -and $heatmap.Count -gt 0) {
        $last = $heatmap[$heatmap.Count - 1]
        $durationSec = [int][Math]::Ceiling($last.startSec + $last.durationSec)
    }
    if ($durationSec -le 0) { $durationSec = 600 }

    $result = Build-ClipsFromHeatmap -Heatmap $heatmap -Chapters $chapters -DurationSeconds $durationSec -TargetDuration $TargetDuration -MaxClips $MaxClips -Sensitivity $Sensitivity

    # Inject 1 guaranteed Deep Talk / Intense Serious Conversation clip into the results!
    try {
        $deepClip = Get-DeepTalkFromTranscript -Html $html -Chapters $chapters -Heatmap $heatmap -DurationSeconds $durationSec -TargetDuration $TargetDuration
        if ($deepClip -and $result.clips) {
            $clipList = New-Object System.Collections.ArrayList
            foreach ($ec in @($result.clips)) { [void]$clipList.Add($ec) }

            # Ensure all existing clips carry category/badgeLabel
            foreach ($c in $clipList) {
                if (-not ($c.PSObject.Properties.Name -contains "category")) {
                    $c | Add-Member -NotePropertyName category -NotePropertyValue "viral" -Force
                }
                if (-not ($c.PSObject.Properties.Name -contains "badgeLabel")) {
                    $c | Add-Member -NotePropertyName badgeLabel -NotePropertyValue "🔥 Momen Seru" -Force
                }
            }

            # Check if deepClip already overlaps an existing clip cleanly; if yes, promote that clip to Deep Talk; if not, replace last or append!
            $matchedIdx = -1
            for ($k = 0; $k -lt $clipList.Count; $k++) {
                $ex = $clipList[$k]
                $ovS = [Math]::Max($deepClip.start, $ex.start)
                $ovE = [Math]::Min($deepClip.end, $ex.end)
                if (($ovE - $ovS) -gt ([Math]::Min($deepClip.duration, $ex.duration) * 0.35)) {
                    $matchedIdx = $k
                    break
                }
            }

            if ($matchedIdx -ge 0) {
                $clipList[$matchedIdx] | Add-Member -NotePropertyName category -NotePropertyValue "deep_talk" -Force
                $clipList[$matchedIdx] | Add-Member -NotePropertyName badgeLabel -NotePropertyValue "🎭 Deep Talk / Obrolan Serius" -Force
                $clipList[$matchedIdx] | Add-Member -NotePropertyName reason -NotePropertyValue $deepClip.reason -Force
            } elseif ($clipList.Count -ge 2) {
                $deepItem = [PSCustomObject]@{
                    id         = "clip_deep"
                    rank       = $clipList.Count
                    title      = "$($deepClip.title) (" + (Format-TimeLabel $deepClip.start) + ")"
                    start      = $deepClip.start
                    end        = $deepClip.end
                    duration   = $deepClip.duration
                    peakTime   = $deepClip.peakTime
                    score      = $deepClip.score
                    intensity  = $deepClip.intensity
                    category   = "deep_talk"
                    badgeLabel = "🎭 Deep Talk / Obrolan Serius"
                    reason     = $deepClip.reason
                    source     = $deepClip.source
                }
                $clipList[$clipList.Count - 1] = $deepItem
            }

            for ($r = 0; $r -lt $clipList.Count; $r++) {
                $clipList[$r].rank = $r + 1
                $clipList[$r].id = "clip_" + ($r + 1)
            }
            $result.clips = @($clipList)
        }
    } catch {}

    return [PSCustomObject]@{
        ok           = $true
        videoId      = $videoId
        url          = "https://www.youtube.com/watch?v=$videoId"
        title        = $title
        author       = $author
        duration     = $durationSec
        viewCount    = $viewCount
        isLive       = $isLive
        thumbnail    = $thumbnail
        hasHeatmap   = ($heatmap.Count -ge 5)
        sourceMethod = $result.sourceMethod
        heatmap      = $result.heatmap
        chapters     = @($chapters)
        clips        = $result.clips
    }
}

function Send-HttpResponse {
    param(
        [System.IO.Stream]$Stream,
        [int]$StatusCode,
        [string]$StatusText,
        [string]$ContentType,
        [byte[]]$BodyBytes,
        [hashtable]$ExtraHeaders = @{}
    )
    if (-not $BodyBytes) { $BodyBytes = [byte[]]@() }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append("HTTP/1.1 $StatusCode $StatusText`r`n")
    [void]$sb.Append("Content-Type: $ContentType`r`n")
    [void]$sb.Append("Content-Length: $($BodyBytes.Length)`r`n")
    [void]$sb.Append("Access-Control-Allow-Origin: *`r`n")
    [void]$sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS`r`n")
    [void]$sb.Append("Access-Control-Allow-Headers: Content-Type, Range, Authorization`r`n")
    [void]$sb.Append("Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length`r`n")
    [void]$sb.Append("Connection: close`r`n")
    foreach ($k in $ExtraHeaders.Keys) {
        [void]$sb.Append("${k}: $($ExtraHeaders[$k])`r`n")
    }
    [void]$sb.Append("`r`n")
    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($sb.ToString())
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($BodyBytes.Length -gt 0) {
        $Stream.Write($BodyBytes, 0, $BodyBytes.Length)
    }
    $Stream.Flush()
}

function Send-Json {
    param(
        [System.IO.Stream]$Stream,
        $Object,
        [int]$StatusCode = 200
    )
    $json = $Object | ConvertTo-Json -Depth 10 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $stText = switch ($StatusCode) {
        200 { "OK" }
        400 { "Bad Request" }
        401 { "Unauthorized" }
        403 { "Forbidden" }
        404 { "Not Found" }
        409 { "Conflict" }
        default { "Error" }
    }
    Send-HttpResponse -Stream $Stream -StatusCode $StatusCode -StatusText $stText -ContentType "application/json; charset=utf-8" -BodyBytes $bytes
}

function Send-File {
    param(
        [System.IO.Stream]$Stream,
        [string]$FilePath,
        [string]$ContentType,
        [string]$DownloadName = $null
    )
    if (-not (Test-Path $FilePath)) {
        Send-Json -Stream $Stream -Object ([PSCustomObject]@{ ok = $false; error = "File tidak ditemukan." }) -StatusCode 404
        return
    }
    $bytes = [System.IO.File]::ReadAllBytes($FilePath)
    $extra = @{}
    if ($DownloadName) {
        $extra["Content-Disposition"] = "attachment; filename=`"$DownloadName`""
    }
    Send-HttpResponse -Stream $Stream -StatusCode 200 -StatusText "OK" -ContentType $ContentType -BodyBytes $bytes -ExtraHeaders $extra
}

function Send-VideoRange {
    param(
        [System.IO.Stream]$Stream,
        [string]$FilePath,
        [string]$RangeHeader = $null,
        [string]$DownloadName = $null
    )
    if (-not (Test-Path $FilePath)) {
        Send-Json -Stream $Stream -Object ([PSCustomObject]@{ ok = $false; error = "File klip tidak ditemukan." }) -StatusCode 404
        return
    }

    $fi = Get-Item $FilePath
    $totalLen = [long]$fi.Length
    $start = [long]0
    $end = $totalLen - 1
    $isPartial = $false

    if (-not $DownloadName -and $RangeHeader -and ($RangeHeader -match 'bytes=(\d*)-(\d*)')) {
        $isPartial = $true
        if ($Matches[1] -ne "") { $start = [long]$Matches[1] }
        if ($Matches[2] -ne "") { $end = [long]$Matches[2] }
        if ($start -ge $totalLen) { $start = 0 }
        if ($end -ge $totalLen -or $end -lt $start) { $end = $totalLen - 1 }
    }

    $chunkLen = ($end - $start) + 1
    $sb = New-Object System.Text.StringBuilder
    if ($isPartial) {
        [void]$sb.Append("HTTP/1.1 206 Partial Content`r`n")
        [void]$sb.Append("Content-Range: bytes $start-$end/$totalLen`r`n")
    } else {
        [void]$sb.Append("HTTP/1.1 200 OK`r`n")
    }
    [void]$sb.Append("Content-Type: video/mp4`r`n")
    [void]$sb.Append("Accept-Ranges: bytes`r`n")
    [void]$sb.Append("Content-Length: $chunkLen`r`n")
    [void]$sb.Append("Access-Control-Allow-Origin: *`r`n")
    [void]$sb.Append("Cache-Control: no-cache`r`n")
    if ($DownloadName) {
        [void]$sb.Append("Content-Disposition: attachment; filename=`"$DownloadName`"`r`n")
    }
    [void]$sb.Append("Connection: close`r`n`r`n")

    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($sb.ToString())
    $Stream.Write($headerBytes, 0, $headerBytes.Length)

    $fs = [System.IO.File]::Open($FilePath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        [void]$fs.Seek($start, [System.IO.SeekOrigin]::Begin)
        $buf = New-Object byte[] 65536
        $remaining = $chunkLen
        while ($remaining -gt 0) {
            $toRead = [int][Math]::Min([long]$buf.Length, $remaining)
            $read = $fs.Read($buf, 0, $toRead)
            if ($read -le 0) { break }
            $Stream.Write($buf, 0, $read)
            $remaining -= $read
        }
        $Stream.Flush()
    } finally {
        $fs.Close()
    }
}

function Read-HttpRequest {
    param([System.Net.Sockets.NetworkStream]$Stream)
    $Stream.ReadTimeout = 10000
    $ms = New-Object System.IO.MemoryStream
    $buf = New-Object byte[] 4096
    $headerEnd = -1

    while ($headerEnd -lt 0) {
        $n = $Stream.Read($buf, 0, $buf.Length)
        if ($n -le 0) { break }
        $ms.Write($buf, 0, $n)
        $all = $ms.ToArray()
        $str = [System.Text.Encoding]::ASCII.GetString($all)
        $headerEnd = $str.IndexOf("`r`n`r`n")
        if ($all.Length -gt 65536) { break }
    }

    if ($headerEnd -lt 0) { return $null }

    $allBytes = $ms.ToArray()
    $headerText = [System.Text.Encoding]::ASCII.GetString($allBytes, 0, $headerEnd)
    $lines = $headerText -split "`r`n"
    if ($lines.Count -lt 1) { return $null }

    $reqParts = $lines[0] -split " "
    if ($reqParts.Count -lt 2) { return $null }

    $method = $reqParts[0].ToUpper()
    $rawUrl = $reqParts[1]
    $headers = @{}
    for ($i = 1; $i -lt $lines.Count; $i++) {
        $colon = $lines[$i].IndexOf(':')
        if ($colon -gt 0) {
            $hk = $lines[$i].Substring(0, $colon).Trim().ToLower()
            $hv = $lines[$i].Substring($colon + 1).Trim()
            $headers[$hk] = $hv
        }
    }

    $contentLen = 0
    if ($headers.ContainsKey("content-length") -and ($headers["content-length"] -match '^\d+$')) {
        $contentLen = [int]$headers["content-length"]
    }

    $bodyStart = $headerEnd + 4
    $bodyBytes = New-Object System.IO.MemoryStream
    if ($allBytes.Length -gt $bodyStart) {
        $bodyBytes.Write($allBytes, $bodyStart, $allBytes.Length - $bodyStart)
    }

    while ($bodyBytes.Length -lt $contentLen) {
        $rem = $contentLen - $bodyBytes.Length
        $toRead = [Math]::Min($buf.Length, $rem)
        $n = $Stream.Read($buf, 0, $toRead)
        if ($n -le 0) { break }
        $bodyBytes.Write($buf, 0, $n)
    }

    $bodyText = [System.Text.Encoding]::UTF8.GetString($bodyBytes.ToArray())
    $qIdx = $rawUrl.IndexOf('?')
    $path = if ($qIdx -ge 0) { $rawUrl.Substring(0, $qIdx) } else { $rawUrl }
    $query = if ($qIdx -ge 0) { $rawUrl.Substring($qIdx + 1) } else { "" }

    return [PSCustomObject]@{
        Method  = $method
        Path    = $path
        Query   = $query
        Headers = $headers
        Body    = $bodyText
    }
}

function Format-Inv {
    param([double]$Value)
    return $Value.ToString("0.####", [System.Globalization.CultureInfo]::InvariantCulture)
}

function Capture-YouTubeScanFrames {
    param(
        [string]$VideoId,
        [double[]]$Times = @(15, 60, 120)
    )
    if ($VideoId -notmatch '^[a-zA-Z0-9_-]{11}$') {
        throw "Video ID tidak valid."
    }

    $ytdlp = Find-Tool "yt-dlp"
    $ffmpeg = Find-Tool "ffmpeg"
    $frames = New-Object System.Collections.ArrayList

    # 1. Fast path: use already-cached raw clips for this VideoId if available!
    $cachedRaws = Get-ChildItem -Path $ClipsDir -Filter "raw_${VideoId}_*.mp4" -ErrorAction SilentlyContinue | Where-Object { $_.Length -gt 8192 } | Select-Object -First 3
    if ($ffmpeg -and $cachedRaws -and $cachedRaws.Count -gt 0) {
        $idx = 0
        foreach ($raw in $cachedRaws) {
            $tmpJpg = Join-Path $ClipsDir "scan_multi_${VideoId}_${idx}.jpg"
            $oldEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & $ffmpeg -y -ss 8 -i $raw.FullName -vframes 1 -vf "scale=960:-2" -q:v 3 $tmpJpg 2>$null | Out-Null
            $ErrorActionPreference = $oldEap
            if (Test-Path $tmpJpg) {
                $bytes = [System.IO.File]::ReadAllBytes($tmpJpg)
                Remove-Item $tmpJpg -Force -ErrorAction SilentlyContinue
                if ($bytes.Length -gt 1500) {
                    [void]$frames.Add("data:image/jpeg;base64," + [Convert]::ToBase64String($bytes))
                }
            }
            $idx++
        }
        # If only 1 cached raw file existed, grab 2 more frames at different seconds from it
        if ($frames.Count -eq 1) {
            $firstRaw = $cachedRaws[0].FullName
            foreach ($secOff in @(3, 18)) {
                $tmpJpg = Join-Path $ClipsDir "scan_multi_${VideoId}_extra_${secOff}.jpg"
                $oldEap = $ErrorActionPreference
                $ErrorActionPreference = "Continue"
                & $ffmpeg -y -ss $secOff -i $firstRaw -vframes 1 -vf "scale=640:-2" -q:v 4 $tmpJpg 2>$null | Out-Null
                $ErrorActionPreference = $oldEap
                if (Test-Path $tmpJpg) {
                    $bytes = [System.IO.File]::ReadAllBytes($tmpJpg)
                    Remove-Item $tmpJpg -Force -ErrorAction SilentlyContinue
                    if ($bytes.Length -gt 1500) {
                        [void]$frames.Add("data:image/jpeg;base64," + [Convert]::ToBase64String($bytes))
                    }
                }
            }
        }
    }

    # 2. Stream URL path: grab 3 real video frames across distinct clip timestamps
    if ($frames.Count -lt 2 -and $ytdlp -and $ffmpeg) {
        try {
            $ytUrl = "https://www.youtube.com/watch?v=$VideoId"
            $oldEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            $streamUrls = & $ytdlp --no-playlist -g -f "bv*[height<=720][ext=mp4]/bv*[height<=720]/b[ext=mp4]/b" $ytUrl 2>$null
            $ErrorActionPreference = $oldEap

            $videoStreamUrl = if ($streamUrls) { @($streamUrls)[0] } else { $null }
            if ($videoStreamUrl -and $videoStreamUrl.StartsWith("http")) {
                $i = 0
                foreach ($t in ($Times | Select-Object -First 3)) {
                    $tmpJpg = Join-Path $ClipsDir "scan_stream_${VideoId}_${i}.jpg"
                    $tArg = Format-Inv ([Math]::Max(0, $t))
                    $oldEap2 = $ErrorActionPreference
                    $ErrorActionPreference = "Continue"
                    & $ffmpeg -y -ss $tArg -i $videoStreamUrl -vframes 1 -vf "scale=960:-2" -q:v 3 $tmpJpg 2>$null | Out-Null
                    $ErrorActionPreference = $oldEap2
                    if (Test-Path $tmpJpg) {
                        $bytes = [System.IO.File]::ReadAllBytes($tmpJpg)
                        Remove-Item $tmpJpg -Force -ErrorAction SilentlyContinue
                        if ($bytes.Length -gt 1500) {
                            [void]$frames.Add("data:image/jpeg;base64," + [Convert]::ToBase64String($bytes))
                        }
                    }
                    $i++
                }
            }
        } catch {}
    }

    # 3. Last-resort real-video fallback: download tiny 4-sec snippet via yt-dlp & extract 3 frames
    if ($frames.Count -eq 0 -and $ytdlp -and $ffmpeg) {
        try {
            $t0 = if ($Times -and $Times.Count -gt 0) { [int][Math]::Max(0, $Times[0]) } else { 15 }
            $snipFile = Join-Path $ClipsDir "scan_snip_${VideoId}.mp4"
            $oldEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & $ytdlp --no-playlist --ffmpeg-location (Split-Path -Parent $ffmpeg) --download-sections "*${t0}-$($t0 + 4)" -f "bv*[height<=720][ext=mp4]/b[ext=mp4]/b" --merge-output-format mp4 -o $snipFile "https://www.youtube.com/watch?v=$VideoId" 2>$null | Out-Null
            $ErrorActionPreference = $oldEap
            if (Test-Path $snipFile) {
                foreach ($off in @(0.5, 2.0, 3.5)) {
                    $tmpJpg = Join-Path $ClipsDir "scan_sn_${VideoId}_$([int]($off*10)).jpg"
                    $oldEap2 = $ErrorActionPreference
                    $ErrorActionPreference = "Continue"
                    & $ffmpeg -y -ss (Format-Inv $off) -i $snipFile -vframes 1 -vf "scale=640:-2" -q:v 4 $tmpJpg 2>$null | Out-Null
                    $ErrorActionPreference = $oldEap2
                    if (Test-Path $tmpJpg) {
                        $bytes = [System.IO.File]::ReadAllBytes($tmpJpg)
                        Remove-Item $tmpJpg -Force -ErrorAction SilentlyContinue
                        if ($bytes.Length -gt 1500) {
                            [void]$frames.Add("data:image/jpeg;base64," + [Convert]::ToBase64String($bytes))
                        }
                    }
                }
                Remove-Item $snipFile -Force -ErrorAction SilentlyContinue
            }
        } catch {}
    }

    Write-Host "[AutoClip] AI Facecam Scan: berhasil menangkap $($frames.Count) frame video asli ($VideoId)." -ForegroundColor Green
    return [PSCustomObject]@{
        ok     = ($frames.Count -gt 0)
        count  = $frames.Count
        frames = @($frames)
    }
}

function Capture-YouTubeFrame {
    param(
        [string]$VideoId,
        [double]$TimeSec = 10
    )
    if ($VideoId -notmatch '^[a-zA-Z0-9_-]{11}$') {
        throw "Video ID tidak valid."
    }

    $ytdlp = Find-Tool "yt-dlp"
    $ffmpeg = Find-Tool "ffmpeg"
    $frameFile = Join-Path $ClipsDir "scan_frame_${VideoId}_$([int]$TimeSec).jpg"
    $source = "thumbnail"

    if ($ytdlp -and $ffmpeg) {
        try {
            $ytUrl = "https://www.youtube.com/watch?v=$VideoId"
            $oldEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            $streamUrls = & $ytdlp --no-playlist -g -f "bv*[height<=720][ext=mp4]/bv*[height<=720]/b[ext=mp4]/b" $ytUrl 2>$null
            $ErrorActionPreference = $oldEap

            $videoStreamUrl = $null
            if ($streamUrls) {
                $videoStreamUrl = @($streamUrls)[0]
            }

            if ($videoStreamUrl -and $videoStreamUrl.StartsWith("http")) {
                $tArg = Format-Inv ([Math]::Max(0, $TimeSec))
                $ffArgs = @(
                    "-y",
                    "-ss", $tArg,
                    "-i", $videoStreamUrl,
                    "-vframes", "1",
                    "-vf", "scale=960:-2",
                    "-q:v", "3",
                    $frameFile
                )
                $oldEap2 = $ErrorActionPreference
                $ErrorActionPreference = "Continue"
                & $ffmpeg @ffArgs 2>$null | Out-Null
                $ErrorActionPreference = $oldEap2

                if (Test-Path $frameFile) {
                    $info = Get-Item $frameFile
                    if ($info.Length -gt 2000) {
                        $source = "video_frame"
                    }
                }
            }
        } catch {
            # Fallback to thumbnail below
        }
    }

    if ($source -eq "video_frame" -and (Test-Path $frameFile)) {
        $bytes = [System.IO.File]::ReadAllBytes($frameFile)
        Remove-Item $frameFile -Force -ErrorAction SilentlyContinue
        $b64 = [Convert]::ToBase64String($bytes)
        return [PSCustomObject]@{
            ok     = $true
            source = "video_frame"
            image  = "data:image/jpeg;base64,$b64"
        }
    }

    # Fallback: fetch YouTube HD thumbnail
    $client = New-Object System.Net.Http.HttpClient
    $client.Timeout = [TimeSpan]::FromSeconds(15)
    try {
        foreach ($thumbUrl in @("https://i.ytimg.com/vi/$VideoId/maxresdefault.jpg", "https://i.ytimg.com/vi/$VideoId/hqdefault.jpg")) {
            $resp = $client.GetAsync($thumbUrl).GetAwaiter().GetResult()
            if ($resp.IsSuccessStatusCode) {
                $bytes = $resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
                if ($bytes.Length -gt 2000) {
                    $b64 = [Convert]::ToBase64String($bytes)
                    return [PSCustomObject]@{
                        ok     = $true
                        source = "thumbnail"
                        image  = "data:image/jpeg;base64,$b64"
                    }
                }
            }
        }
    } finally {
        $client.Dispose()
    }

    throw "Gagal mengambil frame dari video YouTube."
}

function Ensure-RawYouTubeSegment {
    param(
        [string]$VideoId,
        [double]$StartSec,
        [double]$EndSec
    )
    if ($VideoId -notmatch '^[a-zA-Z0-9_-]{11}$') {
        throw "Video ID tidak valid."
    }
    $dur = $EndSec - $StartSec
    if ($dur -le 0 -or $dur -gt 185) {
        throw "Durasi klip harus antara 1 sampai 180 detik."
    }
    $ytdlp = Find-Tool "yt-dlp"
    $ffmpeg = Find-Tool "ffmpeg"
    if (-not $ytdlp -or -not $ffmpeg) {
        throw "TOOLS_MISSING: yt-dlp atau ffmpeg belum terpasang. Jalankan INSTALL_EXPORT_TOOLS.bat untuk mengaktifkan auto-render MP4."
    }
    $sInt = [int][Math]::Floor($StartSec)
    $eInt = [int][Math]::Ceiling($EndSec)
    $rawName = "raw_${VideoId}_${sInt}-${eInt}.mp4"
    $rawFile = Join-Path $ClipsDir $rawName

    $needDownload = -not (Test-Path $rawFile) -or ((Get-Item $rawFile).Length -lt 8192)
    if ($needDownload) {
        $sectionArg = "*${sInt}-${eInt}"
        $ytUrl = "https://www.youtube.com/watch?v=$VideoId"
        $ytArgs = @(
            "--no-playlist",
            "--ffmpeg-location", (Split-Path -Parent $ffmpeg),
            "--download-sections", $sectionArg,
            "--force-keyframes-at-cuts",
            "-f", "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
            "--merge-output-format", "mp4",
            "-o", $rawFile,
            $ytUrl
        )
        Write-Host "[AutoClip] Mengunduh segmen $sectionArg dari $VideoId ..." -ForegroundColor Cyan
        $oldEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        & $ytdlp @ytArgs 2>&1 | Out-Host
        $ytExit = $LASTEXITCODE
        $ErrorActionPreference = $oldEap
        if ($ytExit -ne 0 -or -not (Test-Path $rawFile)) {
            throw "Gagal mengunduh potongan video dari YouTube (yt-dlp exit code $ytExit)."
        }
    }
    return [PSCustomObject]@{
        rawFile = $rawFile
        rawName = $rawName
        sInt    = $sInt
        eInt    = $eInt
        dur     = ($eInt - $sInt)
        ffmpeg  = $ffmpeg
    }
}

function Extract-ClipScanFrames {
    param(
        [string]$VideoId,
        [double]$StartSec,
        [double]$EndSec,
        [string]$Mode = "gameplay"
    )
    $seg = Ensure-RawYouTubeSegment -VideoId $VideoId -StartSec $StartSec -EndSec $EndSec
    $ffmpeg = $seg.ffmpeg
    $rawFile = $seg.rawFile
    $dur = [Math]::Max(2.0, [double]$seg.dur)

    if ($Mode -eq "podcast") {
        # Paired frames spaced +0.35s apart in up to 10 responsive windows so browser Face + Pose + Object AI tracks speakers & held phones/sponsors cleanly!
        $winDur = [Math]::Max(2.2, $dur / 10.0)
        if (($dur / $winDur) -gt 10) { $winDur = $dur / 10.0 }
        $pairs = New-Object System.Collections.ArrayList
        $idx = 0
        for ($ws = 0.0; $ws -lt ($dur - 0.5); $ws += $winDur) {
            $we = [Math]::Min($dur, $ws + $winDur)
            $tA = [Math]::Min([Math]::Max(0.2, $ws + (($we - $ws) * 0.35)), [Math]::Max(0.2, $dur - 0.6))
            $tB = [Math]::Min($dur - 0.1, $tA + 0.35)

            $jpgA = Join-Path $ClipsDir "pscan_${VideoId}_${idx}_A.jpg"
            $jpgB = Join-Path $ClipsDir "pscan_${VideoId}_${idx}_B.jpg"
            $oldEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & $ffmpeg -y -ss (Format-Inv $tA) -i $rawFile -vframes 1 -vf "scale=1024:-2" -q:v 2 $jpgA 2>$null | Out-Null
            & $ffmpeg -y -ss (Format-Inv $tB) -i $rawFile -vframes 1 -vf "scale=1024:-2" -q:v 2 $jpgB 2>$null | Out-Null
            $ErrorActionPreference = $oldEap

            $b64A = ""; $b64B = ""
            if (Test-Path $jpgA) {
                $bytesA = [System.IO.File]::ReadAllBytes($jpgA)
                Remove-Item $jpgA -Force -ErrorAction SilentlyContinue
                if ($bytesA.Length -gt 1000) { $b64A = "data:image/jpeg;base64," + [Convert]::ToBase64String($bytesA) }
            }
            if (Test-Path $jpgB) {
                $bytesB = [System.IO.File]::ReadAllBytes($jpgB)
                Remove-Item $jpgB -Force -ErrorAction SilentlyContinue
                if ($bytesB.Length -gt 1000) { $b64B = "data:image/jpeg;base64," + [Convert]::ToBase64String($bytesB) }
            }
            if ($b64A -and $b64B) {
                [void]$pairs.Add([PSCustomObject]@{
                    idx      = $idx
                    start    = [Math]::Round($ws, 2)
                    end      = [Math]::Round($we, 2)
                    frameA   = $b64A
                    frameB   = $b64B
                })
            }
            $idx++
        }
        return [PSCustomObject]@{
            ok       = ($pairs.Count -gt 0)
            mode     = "podcast"
            duration = $dur
            pairs    = @($pairs)
        }
    } else {
        # Gameplay: 5 crisp HD frames from the ACTUAL downloaded raw segment so real human webcam facecam is locked reliably!
        $frames = New-Object System.Collections.ArrayList
        $fracs = @(0.08, 0.28, 0.50, 0.72, 0.90)
        for ($i = 0; $i -lt $fracs.Count; $i++) {
            $ts = [Math]::Max(0.2, [Math]::Min($dur - 0.2, $dur * $fracs[$i]))
            $jpg = Join-Path $ClipsDir "gscan_${VideoId}_${i}.jpg"
            $oldEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & $ffmpeg -y -ss (Format-Inv $ts) -i $rawFile -vframes 1 -vf "scale=1280:-2" -q:v 2 $jpg 2>$null | Out-Null
            $ErrorActionPreference = $oldEap
            if (Test-Path $jpg) {
                $bytes = [System.IO.File]::ReadAllBytes($jpg)
                Remove-Item $jpg -Force -ErrorAction SilentlyContinue
                if ($bytes.Length -gt 1200) {
                    [void]$frames.Add("data:image/jpeg;base64," + [Convert]::ToBase64String($bytes))
                }
            }
        }
        return [PSCustomObject]@{
            ok       = ($frames.Count -gt 0)
            mode     = "gameplay"
            duration = $dur
            frames   = @($frames)
        }
    }
}

function Build-AspectCropFilter {
    param(
        $Box,
        [int]$TargetW,
        [int]$TargetH,
        [string]$InLabel = "",
        [string]$OutLabel = "",
        [double]$SegDur = 0
    )
    $bx = if ($Box -and $null -ne $Box.x) { [Math]::Max(0.0, [Math]::Min(0.88, [double]$Box.x)) } else { 0.25 }
    $by = if ($Box -and $null -ne $Box.y) { [Math]::Max(0.0, [Math]::Min(0.88, [double]$Box.y)) } else { 0.05 }
    $bw = if ($Box -and $null -ne $Box.w) { [Math]::Max(0.12, [Math]::Min(1.0 - $bx, [double]$Box.w)) } else { 0.50 }
    $bh = if ($Box -and $null -ne $Box.h) { [Math]::Max(0.12, [Math]::Min(1.0 - $by, [double]$Box.h)) } else { 0.85 }
    $useContain = ($Box -and ($Box.PSObject.Properties.Name -contains "contain") -and [bool]$Box.contain)
    $hasAlt = ($Box -and ($Box.PSObject.Properties.Name -contains "altStart") -and ($Box.PSObject.Properties.Name -contains "altEnd") -and ([double]$Box.altEnd -gt ([double]$Box.altStart + 0.4)) -and $SegDur -gt 0.2)
    $cropBase = "crop=iw*$(Format-Inv $bw):ih*$(Format-Inv $bh):iw*$(Format-Inv $bx):ih*$(Format-Inv $by)"

    $uid = ($InLabel -replace '[^a-zA-Z0-9]', '')
    if (-not $uid) { $uid = "u0" }

    $preTrim = ""
    if ($hasAlt) {
        $aStart = [Math]::Max(0.0, [double]$Box.altStart)
        $aEnd = [Math]::Min($aStart + 4.0, [double]$Box.altEnd)
        $aSpan = $aEnd - $aStart
        if ($SegDur -le $aSpan) {
            $preTrim = "trim=start=$(Format-Inv $aStart):end=$(Format-Inv ($aStart + $SegDur)),setpts=PTS-STARTPTS,"
        } else {
            $preTrim = "trim=start=$(Format-Inv $aStart):end=$(Format-Inv $aEnd),setpts=PTS-STARTPTS,loop=loop=-1:size=450,trim=duration=$(Format-Inv $SegDur),setpts=PTS-STARTPTS,"
        }
    }

    if ($useContain -and $InLabel -and $OutLabel) {
        return "${InLabel}${preTrim}${cropBase},split=2[bg_${uid}][fg_${uid}];[bg_${uid}]scale=${TargetW}:${TargetH}:force_original_aspect_ratio=increase,crop=${TargetW}:${TargetH},boxblur=22:5,eq=brightness=-0.10:saturation=0.90[bgb_${uid}];[fg_${uid}]scale=${TargetW}:${TargetH}:force_original_aspect_ratio=decrease[fgs_${uid}];[bgb_${uid}][fgs_${uid}]overlay=(W-w)/2:(H-h)/2,setsar=1${OutLabel}"
    }
    $fCore = "${preTrim}${cropBase},scale=${TargetW}:${TargetH}:force_original_aspect_ratio=increase,crop=${TargetW}:${TargetH},setsar=1"
    if ($InLabel -and $OutLabel) { return "${InLabel}${fCore}${OutLabel}" }
    return $fCore
}

function Prepare-YouTubeClip {
    param(
        [string]$VideoId,
        [double]$StartSec,
        [double]$EndSec,
        [string]$Aspect = "9:16-split",
        $Facecam = $null,
        [string]$SplitOrder = "cam-top",
        [double]$CamRatio = 0.38,
        $TimelineSegments = $null,
        $PartnerSegment = $null,
        [bool]$DonorBoost = $false
    )
    $ffPreset = if ($DonorBoost) { "superfast" } else { "veryfast" }
    if ($DonorBoost) {
        Write-Host "[AutoClip] ⚡ DONATUR BOOST RENDERING +25% aktif (-preset superfast)" -ForegroundColor Yellow
    }
    $seg = Ensure-RawYouTubeSegment -VideoId $VideoId -StartSec $StartSec -EndSec $EndSec
    $sInt = $seg.sInt
    $eInt = $seg.eInt
    $rawFile = $seg.rawFile
    $rawName = $seg.rawName
    $ffmpeg = $seg.ffmpeg

    $safeAspect = ($Aspect -replace '[^a-zA-Z0-9-]', '')
    $safeOrder = if ($SplitOrder -eq "game-top") { "game-top" } else { "cam-top" }

    # Normalize facecam coords for deterministic cache filename
    $fx = 0.02; $fy = 0.65; $fw = 0.28; $fh = 0.30
    if ($Facecam) {
        if ($null -ne $Facecam.x) { $fx = [Math]::Max(0.0, [Math]::Min(0.9, [double]$Facecam.x)) }
        if ($null -ne $Facecam.y) { $fy = [Math]::Max(0.0, [Math]::Min(0.9, [double]$Facecam.y)) }
        if ($null -ne $Facecam.w) { $fw = [Math]::Max(0.08, [Math]::Min(1.0 - $fx, [double]$Facecam.w)) }
        if ($null -ne $Facecam.h) { $fh = [Math]::Max(0.08, [Math]::Min(1.0 - $fy, [double]$Facecam.h)) }
    }
    $ratioClamped = [Math]::Max(0.25, [Math]::Min(0.65, $CamRatio))
    $segHash = ""
    if (($TimelineSegments -and @($TimelineSegments).Count -gt 0) -or $PartnerSegment) {
        $segStr = (@{ t = $TimelineSegments; p = $PartnerSegment } | ConvertTo-Json -Depth 7 -Compress)
        $sha = [System.Security.Cryptography.SHA256]::Create()
        $segHash = ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($segStr))) -replace '-', '').Substring(0, 8).ToLower()
        $sha.Dispose()
    }
    $camSig = if ($Aspect -eq "9:16-split") {
        "{0}_{1}_{2}_{3}_{4}_{5}" -f $safeOrder, [int][Math]::Round($ratioClamped*100), [int][Math]::Round($fx*100), [int][Math]::Round($fy*100), [int][Math]::Round($fw*100), [int][Math]::Round($fh*100)
    } elseif ($segHash) {
        "t_${segHash}"
    } else {
        "std"
    }

    $outName = "autoclip_v8_${VideoId}_${sInt}-${eInt}_${safeAspect}_${camSig}.mp4"
    $outFile = Join-Path $ClipsDir $outName

    # 2. Cached Rendered MP4 (skips FFmpeg if identical layout already rendered)
    $needRender = -not (Test-Path $outFile) -or ((Get-Item $outFile).Length -lt 8192)
    if ($needRender) {
        if ($Aspect -eq "16:9") {
            # Landscape asli: jangan diubah/panning, cukup potong momen penting saja!
            Copy-Item -Path $rawFile -Destination $outFile -Force
        } elseif ($Aspect -eq "9:16-podcast-1" -or $Aspect -eq "9:16-podcast-2") {
            $isDual = ($Aspect -eq "9:16-podcast-2")
            $segs = if ($TimelineSegments -and @($TimelineSegments).Count -ge 1) {
                @($TimelineSegments)
            } elseif ($isDual) {
                # Guarantee Split 2 Layar Atas & Bawah even if client timeline scan failed
                @([PSCustomObject]@{
                    start     = 0
                    end       = 999
                    topBox    = [PSCustomObject]@{ x = 0.02; y = 0.03; w = 0.48; h = 0.92; contain = $true }
                    bottomBox = [PSCustomObject]@{ x = 0.50; y = 0.03; w = 0.48; h = 0.92; contain = $true }
                    isGroup   = $false
                })
            } else {
                @([PSCustomObject]@{
                    start   = 0
                    end     = 999
                    topBox  = [PSCustomObject]@{ x = 0.24; y = 0.03; w = 0.52; h = 0.94; contain = $true }
                    isGroup = $false
                })
            }

            $fcParts = New-Object System.Collections.ArrayList
            $concatRefs = New-Object System.Collections.ArrayList

            $rawClipDur = [Math]::Max(1.0, [double]$seg.dur)
            $useExtPartner = ($isDual -and $PartnerSegment -and ($null -ne $PartnerSegment.start) -and ($null -ne $PartnerSegment.end) -and ([double]$PartnerSegment.end -gt ([double]$PartnerSegment.start + 0.5)))

            if ($useExtPartner) {
                $pSeg = Ensure-RawYouTubeSegment -VideoId $VideoId -StartSec ([double]$PartnerSegment.start) -EndSec ([double]$PartnerSegment.end)
                $altRawFile = $pSeg.rawFile
                $topBox = if ($segs.Count -ge 1 -and $segs[0].topBox) { $segs[0].topBox } else { [PSCustomObject]@{ x = 0.26; y = 0.04; w = 0.48; h = 0.72 } }
                $botBox = if ($PartnerSegment.box) { $PartnerSegment.box } else { [PSCustomObject]@{ x = 0.26; y = 0.04; w = 0.48; h = 0.72 } }
                $topF = Build-AspectCropFilter -Box $topBox -TargetW 1080 -TargetH 960 -InLabel "[0:v]" -OutLabel "[tfin]"
                $botF = Build-AspectCropFilter -Box $botBox -TargetW 1080 -TargetH 960 -InLabel "[1:v]" -OutLabel "[bfin]"
                $fc = "${topF};${botF};[tfin][bfin]vstack=inputs=2:shortest=1[outv]"

                $ffArgs = @(
                    "-y",
                    "-i", $rawFile,
                    "-stream_loop", "-1",
                    "-i", $altRawFile,
                    "-filter_complex", $fc,
                    "-map", "[outv]",
                    "-map", "0:a?",
                    "-t", (Format-Inv $rawClipDur),
                    "-c:v", "libx264",
                    "-preset", $ffPreset,
                    "-crf", "23",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-b:a", "128k",
                    "-shortest",
                    "-movflags", "+faststart",
                    $outFile
                )
            } else {
                if ($segs.Count -eq 1) {
                    $sg = $segs[0]
                    if ($isDual) {
                        $botBox = if ($sg.bottomBox) { $sg.bottomBox } else { [PSCustomObject]@{ x = 0.54; y = 0.04; w = 0.44; h = 0.72 } }
                        $topHasAlt = ($sg.topBox -and ($sg.topBox.PSObject.Properties.Name -contains "altStart") -and ($null -ne $sg.topBox.altStart))
                        $botHasAlt = ($botBox -and ($botBox.PSObject.Properties.Name -contains "altStart") -and ($null -ne $botBox.altStart))
                        $topIn = "[vt]"
                        $botIn = "[vb]"
                        $preSplit = "[0:v]split=2[vt][vb]"
                        if ($topHasAlt) { $topIn = "[valt1]"; $preSplit = "[0:v]split=2[valt1][vb]" }
                        elseif ($botHasAlt) { $botIn = "[valt2]"; $preSplit = "[0:v]split=2[vt][valt2]" }
                        $topChain = Build-AspectCropFilter -Box $sg.topBox -TargetW 1080 -TargetH 960 -InLabel $topIn -OutLabel "[tfin]" -SegDur $rawClipDur
                        $botChain = Build-AspectCropFilter -Box $botBox -TargetW 1080 -TargetH 960 -InLabel $botIn -OutLabel "[bfin]" -SegDur $rawClipDur
                        $fc = "${preSplit};${topChain};${botChain};[tfin][bfin]vstack=inputs=2[outv]"
                    } else {
                        $fc = Build-AspectCropFilter -Box $sg.topBox -TargetW 1080 -TargetH 1920 -InLabel "[0:v]" -OutLabel "[outv]" -SegDur $rawClipDur
                    }
                } else {
                    $splitOuts = (0..($segs.Count - 1) | ForEach-Object { "[vs$_]" }) -join ""
                    [void]$fcParts.Add("[0:v]split=$($segs.Count)${splitOuts}")
                    for ($si = 0; $si -lt $segs.Count; $si++) {
                        $sg = $segs[$si]
                        $sTNum = [Math]::Max(0.0, [double]$sg.start)
                        $eTNum = if ($si -eq ($segs.Count - 1)) { $rawClipDur } else { [Math]::Min($rawClipDur, [double]$sg.end) }
                        $segLen = [Math]::Max(0.5, $eTNum - $sTNum)
                        $sT = Format-Inv $sTNum
                        $eT = if ($si -eq ($segs.Count - 1)) { "" } else { ":end=" + (Format-Inv $eTNum) }
                        $trimExpr = "trim=start=${sT}${eT},setpts=PTS-STARTPTS"
                        if ($isDual) {
                            $botBox = if ($sg.bottomBox) { $sg.bottomBox } else { [PSCustomObject]@{ x = 0.54; y = 0.04; w = 0.44; h = 0.72 } }
                            $topHasAlt = ($sg.topBox -and ($sg.topBox.PSObject.Properties.Name -contains "altStart") -and ($null -ne $sg.topBox.altStart))
                            $botHasAlt = ($botBox -and ($botBox.PSObject.Properties.Name -contains "altStart") -and ($null -ne $botBox.altStart))
                            if ($topHasAlt) {
                                $topChain = Build-AspectCropFilter -Box $sg.topBox -TargetW 1080 -TargetH 960 -InLabel "[vt${si}]" -OutLabel "[t${si}]" -SegDur $segLen
                                $botChain = Build-AspectCropFilter -Box $botBox -TargetW 1080 -TargetH 960 -InLabel "[vb${si}]" -OutLabel "[b${si}]" -SegDur $segLen
                                [void]$fcParts.Add("[vs${si}]split=2[vt${si}][vbr${si}]")
                                [void]$fcParts.Add("[vbr${si}]${trimExpr}[vb${si}]")
                                [void]$fcParts.Add($topChain)
                                [void]$fcParts.Add($botChain)
                                [void]$fcParts.Add("[t${si}][b${si}]vstack=inputs=2[seg${si}]")
                            } elseif ($botHasAlt) {
                                $topChain = Build-AspectCropFilter -Box $sg.topBox -TargetW 1080 -TargetH 960 -InLabel "[vt${si}]" -OutLabel "[t${si}]" -SegDur $segLen
                                $botChain = Build-AspectCropFilter -Box $botBox -TargetW 1080 -TargetH 960 -InLabel "[vb${si}]" -OutLabel "[b${si}]" -SegDur $segLen
                                [void]$fcParts.Add("[vs${si}]split=2[vtr${si}][vb${si}]")
                                [void]$fcParts.Add("[vtr${si}]${trimExpr}[vt${si}]")
                                [void]$fcParts.Add($topChain)
                                [void]$fcParts.Add($botChain)
                                [void]$fcParts.Add("[t${si}][b${si}]vstack=inputs=2[seg${si}]")
                            } else {
                                $topChain = Build-AspectCropFilter -Box $sg.topBox -TargetW 1080 -TargetH 960 -InLabel "[vt${si}]" -OutLabel "[t${si}]" -SegDur $segLen
                                $botChain = Build-AspectCropFilter -Box $botBox -TargetW 1080 -TargetH 960 -InLabel "[vb${si}]" -OutLabel "[b${si}]" -SegDur $segLen
                                [void]$fcParts.Add("[vs${si}]${trimExpr},split=2[vt${si}][vb${si}]")
                                [void]$fcParts.Add($topChain)
                                [void]$fcParts.Add($botChain)
                                [void]$fcParts.Add("[t${si}][b${si}]vstack=inputs=2[seg${si}]")
                            }
                        } else {
                            [void]$fcParts.Add("[vs${si}]${trimExpr}[vp${si}]")
                            [void]$fcParts.Add((Build-AspectCropFilter -Box $sg.topBox -TargetW 1080 -TargetH 1920 -InLabel "[vp${si}]" -OutLabel "[seg${si}]" -SegDur $segLen))
                        }
                        [void]$concatRefs.Add("[seg${si}]")
                    }
                    [void]$fcParts.Add(($concatRefs -join "") + "concat=n=$($segs.Count):v=1:a=0[outv]")
                    $fc = $fcParts -join ";"
                }

                $ffArgs = @(
                    "-y",
                    "-i", $rawFile,
                    "-filter_complex", $fc,
                    "-map", "[outv]",
                    "-map", "0:a?",
                    "-c:v", "libx264",
                    "-preset", $ffPreset,
                    "-crf", "23",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-b:a", "128k",
                    "-shortest",
                    "-movflags", "+faststart",
                    $outFile
                )
            }
            Write-Host "[AutoClip] Merender Podcast Dynamic ($Aspect, $($segs.Count) segmen) ..." -ForegroundColor Cyan
            $oldEap2 = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & $ffmpeg @ffArgs 2>&1 | Out-Host
            $ffExit = $LASTEXITCODE
            $ErrorActionPreference = $oldEap2
            if ($ffExit -ne 0 -or -not (Test-Path $outFile)) {
                throw "Gagal memproses Podcast Dynamic dengan FFmpeg (exit code $ffExit)."
            }
        } elseif ($Aspect -eq "9:16-split") {
            $camH = [int]([Math]::Round((1920.0 * $ratioClamped) / 2.0) * 2)
            $gameH = 1920 - $camH

            $sFx = Format-Inv $fx
            $sFy = Format-Inv $fy
            $sFw = Format-Inv $fw
            $sFh = Format-Inv $fh

            $stackExpr = if ($safeOrder -eq "game-top") { "[game][cam]vstack=inputs=2[outv]" } else { "[cam][game]vstack=inputs=2[outv]" }

            $fc = "[0:v]split=2[vcam][vgame];" +
                  "[vcam]crop=iw*${sFw}:ih*${sFh}:iw*${sFx}:ih*${sFy},scale=1080:${camH}:force_original_aspect_ratio=increase,crop=1080:${camH},setsar=1[cam];" +
                  "[vgame]scale=1080:${gameH}:force_original_aspect_ratio=increase,crop=1080:${gameH},setsar=1[game];" +
                  $stackExpr

            $ffArgs = @(
                "-y",
                "-i", $rawFile,
                "-filter_complex", $fc,
                "-map", "[outv]",
                "-map", "0:a?",
                "-c:v", "libx264",
                "-preset", $ffPreset,
                "-crf", "23",
                "-pix_fmt", "yuv420p",
                "-c:a", "aac",
                "-b:a", "128k",
                "-movflags", "+faststart",
                $outFile
            )
            Write-Host "[AutoClip] Merender Split-Screen Facecam ($safeOrder, cam=${camH}px, game=${gameH}px) ..." -ForegroundColor Cyan
            $oldEap2 = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & $ffmpeg @ffArgs 2>&1 | Out-Host
            $ffExit = $LASTEXITCODE
            $ErrorActionPreference = $oldEap2

            if ($ffExit -ne 0 -or -not (Test-Path $outFile)) {
                throw "Gagal memproses Split-Screen Facecam dengan FFmpeg (exit code $ffExit)."
            }
        } elseif ($Aspect -eq "9:16-game-only") {
            # Gameplay 1 Layar: fokus penuh ke game 1080x1920 (hindari pojok facecam jika terdeteksi)
            $vf = "crop=ih*9/16:ih,scale=1080:1920,setsar=1"
            $ffArgs = @(
                "-y",
                "-i", $rawFile,
                "-vf", $vf,
                "-c:v", "libx264",
                "-preset", $ffPreset,
                "-crf", "23",
                "-pix_fmt", "yuv420p",
                "-c:a", "aac",
                "-b:a", "128k",
                "-movflags", "+faststart",
                $outFile
            )
            Write-Host "[AutoClip] Merender Gameplay 1 Layar ($safeAspect) ..." -ForegroundColor Cyan
            $oldEap2 = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & $ffmpeg @ffArgs 2>&1 | Out-Host
            $ffExit = $LASTEXITCODE
            $ErrorActionPreference = $oldEap2
            if ($ffExit -ne 0 -or -not (Test-Path $outFile)) {
                throw "Gagal memproses Gameplay 1 Layar dengan FFmpeg (exit code $ffExit)."
            }
        } else {
            $vf = ""
            if ($Aspect -eq "9:16") {
                $vf = "crop=ih*9/16:ih,scale=1080:1920"
            } elseif ($Aspect -eq "9:16-blur") {
                $vf = "split[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:6[bgb];[fg]scale=1080:-2[fgs];[bgb][fgs]overlay=(W-w)/2:(H-h)/2"
            } elseif ($Aspect -eq "1:1") {
                $vf = "crop=min(iw\,ih):min(iw\,ih),scale=1080:1080"
            } else {
                $vf = "crop=ih*9/16:ih,scale=1080:1920"
            }

            $ffArgs = @(
                "-y",
                "-i", $rawFile,
                "-vf", $vf,
                "-c:v", "libx264",
                "-preset", $ffPreset,
                "-crf", "23",
                "-pix_fmt", "yuv420p",
                "-c:a", "aac",
                "-b:a", "128k",
                "-movflags", "+faststart",
                $outFile
            )
            Write-Host "[AutoClip] Merender format $Aspect dengan FFmpeg ..." -ForegroundColor Cyan
            $oldEap2 = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            & $ffmpeg @ffArgs 2>&1 | Out-Host
            $ffExit = $LASTEXITCODE
            $ErrorActionPreference = $oldEap2

            if ($ffExit -ne 0 -or -not (Test-Path $outFile)) {
                throw "Gagal memproses format video dengan FFmpeg (exit code $ffExit)."
            }
        }
    }

    $sizeBytes = (Get-Item $outFile).Length
    return [PSCustomObject]@{
        ok        = $true
        rawFile   = $rawFile
        outFile   = $outFile
        rawUrl    = "/clips/$rawName"
        mp4Url    = "/clips/$outName"
        fileName  = $outName
        sizeBytes = $sizeBytes
    }
}

function Get-DefaultTestimonials {
    return @(
        [PSCustomObject]@{ id = "t_def_1"; name = "TuanBuas"; message = "Terima kasih ali, Overlay STREAM kamu sangat berguna!"; createdAt = "2026-11-01T10:00:00Z" },
        [PSCustomObject]@{ id = "t_def_2"; name = "WandahBatubara"; message = "Semenjak ada website ALI ini. Youtube saya jadi mencapai 20 JUTA SUBS!"; createdAt = "2026-11-02T10:00:00Z" },
        [PSCustomObject]@{ id = "t_def_3"; name = "KeanTK"; message = "Ini website terkeren seindonesia, Saya kasih ⭐⭐⭐⭐⭐"; createdAt = "2026-11-03T10:00:00Z" },
        [PSCustomObject]@{ id = "t_def_4"; name = "JuiceBubir"; message = "Looks like I'm done being a musician ever since this website came along, I think I'll just become a streamer instead!"; createdAt = "2026-11-04T10:00:00Z" },
        [PSCustomObject]@{ id = "t_def_5"; name = "NasiGang"; message = "Berkat website ini saya jadi streamer NOMOR 1!!!"; createdAt = "2026-11-05T10:00:00Z" },
        [PSCustomObject]@{ id = "t_def_6"; name = "LutpaHutanan"; message = "keren banget kamu ALI!!"; createdAt = "2026-11-06T10:00:00Z" }
    )
}

function To-ArrayList {
    param($Items)
    $list = New-Object System.Collections.ArrayList
    if ($null -ne $Items) {
        foreach ($it in @($Items)) {
            if ($null -ne $it) { [void]$list.Add($it) }
        }
    }
    return ,$list
}

function Load-DonationConfig {
    $defaultDiscord = "https://discord.com/api/webhooks/1577913562527957094/xpa_jPKP2gKK8UHlAjRtoOLkgM3539btIcI_vamH-Jeu7mXP4SPUpmN_lFZVF162w666"
    if (-not (Test-Path $ConfigFile)) {
        $cfg = [PSCustomObject]@{
            discordWebhookUrl = $defaultDiscord
            takoApiKey        = ""
            discordBotToken   = ""
            discordChannelId  = ""
            minDonorAmount    = 2000
        }
        $json = $cfg | ConvertTo-Json -Depth 5
        [System.IO.File]::WriteAllText($ConfigFile, $json, [System.Text.Encoding]::UTF8)
        return $cfg
    }
    try {
        $raw = [System.IO.File]::ReadAllText($ConfigFile, [System.Text.Encoding]::UTF8)
        $cfg = $raw | ConvertFrom-Json
        if (-not $cfg.discordWebhookUrl) {
            $cfg | Add-Member -NotePropertyName discordWebhookUrl -NotePropertyValue $defaultDiscord -Force
        }
        if (-not $cfg.minDonorAmount -or [int64]$cfg.minDonorAmount -lt 2000) {
            $cfg | Add-Member -NotePropertyName minDonorAmount -NotePropertyValue 2000 -Force
        }
        return $cfg
    } catch {
        return [PSCustomObject]@{
            discordWebhookUrl = $defaultDiscord
            takoApiKey        = ""
            discordBotToken   = ""
            discordChannelId  = ""
            minDonorAmount    = 2000
        }
    }
}

function Get-ClientIp {
    param($Client, $Headers)
    if ($Headers) {
        if ($Headers.ContainsKey("cf-connecting-ip") -and $Headers["cf-connecting-ip"]) {
            return $Headers["cf-connecting-ip"].Trim()
        }
        if ($Headers.ContainsKey("x-forwarded-for") -and $Headers["x-forwarded-for"]) {
            return ($Headers["x-forwarded-for"] -split ",")[0].Trim()
        }
    }
    try {
        if ($Client -and $Client.Client -and $Client.Client.RemoteEndPoint) {
            $ip = $Client.Client.RemoteEndPoint.Address.ToString()
            if ($ip -eq "::1") { return "127.0.0.1" }
            return $ip
        }
    } catch {}
    return "127.0.0.1"
}

function Ensure-AdminAccount {
    param($Db)
    $changed = $false
    $admin = $Db.users | Where-Object { $_.username -eq "Aliluther" } | Select-Object -First 1
    if (-not $admin) {
        $salt = [Guid]::NewGuid().ToString("N").Substring(0, 12)
        $hash = Get-SaltedHash -Password "050705" -Salt $salt
        $nowIso = (Get-Date).ToUniversalTime().ToString("o")
        [void]$Db.users.Add([PSCustomObject]@{
            id           = "admin_aliluther"
            username     = "Aliluther"
            displayName  = "Aliluther"
            avatar       = ""
            email        = "admin@ali.local"
            salt         = $salt
            passwordHash = $hash
            isAdmin      = $true
            isDonor      = $false
            totalDonated = 0
            registeredIp = "127.0.0.1"
            createdAt    = $nowIso
        })
        $changed = $true
    } else {
        if (-not ($admin.PSObject.Properties.Name -contains "isAdmin") -or -not $admin.isAdmin) {
            $admin | Add-Member -NotePropertyName isAdmin -NotePropertyValue $true -Force
            $changed = $true
        }
        if (-not ($admin.PSObject.Properties.Name -contains "displayName") -or -not $admin.displayName) {
            $admin | Add-Member -NotePropertyName displayName -NotePropertyValue $admin.username -Force
            $changed = $true
        }
    }
    if ($changed) { Save-Database -Db $Db }
}

function Ensure-CreatorAccounts {
    param($Db)
    $creatorNames = @("TuanBuas", "WandahBatubara", "KeanTK", "JuiceBubir", "NasiGang", "LutpaHutanan")
    $changed = $false
    $nowIso = (Get-Date).ToUniversalTime().ToString("o")
    $fallbackRand = [Guid]::NewGuid().ToString("N").Substring(0, 16) + "#A9!x"
    foreach ($cName in $creatorNames) {
        $found = $Db.users | Where-Object { $_.username.ToLower() -eq $cName.ToLower() } | Select-Object -First 1
        if (-not $found) {
            $salt = [Guid]::NewGuid().ToString("N").Substring(0, 12)
            $hash = Get-SaltedHash -Password $fallbackRand -Salt $salt
            [void]$Db.users.Add([PSCustomObject]@{
                id           = ("creator_" + $cName.ToLower())
                username     = $cName
                displayName  = $cName
                avatar       = ""
                email        = ($cName.ToLower() + "@creator.ali.local")
                salt         = $salt
                passwordHash = $hash
                isAdmin      = $false
                isHelper     = $false
                isDonor      = $false
                isCreator    = $true
                isVip        = $false
                isBanned     = $false
                mutedUntil   = ""
                mutedUntilMs = [int64]0
                bannedUntil  = ""
                bannedUntilMs = [int64]0
                blockedUsers = @()
                totalDonated = 0
                registeredIp = "127.0.0.1"
                createdAt    = $nowIso
            })
            $changed = $true
        } else {
            if (-not ($found.PSObject.Properties.Name -contains "isCreator") -or -not $found.isCreator) {
                $found | Add-Member -NotePropertyName isCreator -NotePropertyValue $true -Force
                $changed = $true
            }
        }
    }
    if ($changed) { Save-Database -Db $Db }
}

function Load-Database {
    $dbObj = $null
    if (-not (Test-Path $DbFile)) {
        $dbObj = [PSCustomObject]@{
            users         = (To-ArrayList @())
            sessions      = (To-ArrayList @())
            donors        = (To-ArrayList @())
            processedTx   = (To-ArrayList @())
            testimonials  = (To-ArrayList (Get-DefaultTestimonials))
            supportMessages = (To-ArrayList @())
            bannedIps     = (To-ArrayList @())
        }
        Save-Database -Db $dbObj
    } else {
        try {
            $raw = [System.IO.File]::ReadAllText($DbFile, [System.Text.Encoding]::UTF8)
            $db = $raw | ConvertFrom-Json
            $usersList = To-ArrayList $db.users
            $sessList = To-ArrayList $db.sessions
            $donorList = To-ArrayList $db.donors
            $txList = To-ArrayList $db.processedTx
            $bannedIpsList = if ($db.PSObject.Properties.Name -contains "bannedIps") { To-ArrayList $db.bannedIps } else { To-ArrayList @() }
            $hasTestiProp = $db.PSObject.Properties.Name -contains "testimonials"
            $testRaw = if ($hasTestiProp) { $db.testimonials } else { Get-DefaultTestimonials }
            $testList = To-ArrayList $testRaw
            $supportRaw = if ($db.PSObject.Properties.Name -contains "supportMessages") { $db.supportMessages } else { @() }
            $supportList = To-ArrayList $supportRaw
            $needSaveIds = $false
            foreach ($ti in $testList) {
                if (-not ($ti.PSObject.Properties.Name -contains "id") -or -not $ti.id) {
                    $ti | Add-Member -NotePropertyName id -NotePropertyValue ("t_" + [Guid]::NewGuid().ToString("N").Substring(0, 10)) -Force
                    $needSaveIds = $true
                }
            }
            $dbObj = [PSCustomObject]@{
                users        = $usersList
                sessions     = $sessList
                donors       = $donorList
                processedTx  = $txList
                testimonials = $testList
                supportMessages = $supportList
                bannedIps    = $bannedIpsList
            }
            if ($needSaveIds) { Save-Database -Db $dbObj }
        } catch {
            $dbObj = [PSCustomObject]@{
                users        = (To-ArrayList @())
                sessions     = (To-ArrayList @())
                donors       = (To-ArrayList @())
                processedTx  = (To-ArrayList @())
                testimonials = (To-ArrayList (Get-DefaultTestimonials))
                supportMessages = (To-ArrayList @())
                bannedIps    = (To-ArrayList @())
            }
        }
    }
    Ensure-AdminAccount -Db $dbObj
    Ensure-CreatorAccounts -Db $dbObj
    return $dbObj
}

function Save-Database {
    param($Db)
    $bannedIpsVal = if ($Db.PSObject.Properties.Name -contains "bannedIps") { To-ArrayList $Db.bannedIps } else { To-ArrayList @() }
    $safe = [PSCustomObject]@{
        users        = (To-ArrayList $Db.users)
        sessions     = (To-ArrayList $Db.sessions)
        donors       = (To-ArrayList $Db.donors)
        processedTx  = (To-ArrayList $Db.processedTx)
        testimonials = (To-ArrayList $Db.testimonials)
        supportMessages = (To-ArrayList $Db.supportMessages)
        bannedIps    = $bannedIpsVal
    }
    $json = $safe | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($DbFile, $json, [System.Text.Encoding]::UTF8)
}

function Test-IsVip {
    param($Db, [string]$Username)
    if ([string]::IsNullOrWhiteSpace($Username)) { return $false }
    $low = $Username.Trim().ToLower()
    if ($Db -and $Db.users) {
        $u = $Db.users | Where-Object { $_.username.ToLower() -eq $low } | Select-Object -First 1
        if ($u -and ($u.PSObject.Properties.Name -contains "isVip") -and $u.isVip) { return $true }
    }
    return $false
}

function ConvertTo-UtcIsoAndMs {
    param($Val)
    if (-not $Val) { return @{ iso = ""; ms = [int64]0 } }
    try {
        $dt = if ($Val -is [DateTime]) {
            if ($Val.Kind -eq [DateTimeKind]::Unspecified) {
                [DateTime]::SpecifyKind($Val, [DateTimeKind]::Utc)
            } else {
                $Val.ToUniversalTime()
            }
        } else {
            [DateTime]::Parse([string]$Val, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime()
        }
        $ms = ([DateTimeOffset]$dt).ToUnixTimeMilliseconds()
        return @{ iso = $dt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"); ms = $ms }
    } catch {
        return @{ iso = ""; ms = [int64]0 }
    }
}

function Test-IsUserMuted {
    param($User)
    if (-not $User) { return @{ muted = $false; mutedUntil = ""; mutedUntilMs = [int64]0 } }
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

    if ($User.PSObject.Properties.Name -contains "mutedUntilMs" -and $User.mutedUntilMs) {
        $muMs = [int64]$User.mutedUntilMs
        if ($muMs -gt $nowMs) {
            $dtIso = [DateTimeOffset]::FromUnixTimeMilliseconds($muMs).UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
            return @{ muted = $true; mutedUntil = $dtIso; mutedUntilMs = $muMs }
        }
    }

    $muRaw = if ($User.PSObject.Properties.Name -contains "mutedUntil" -and $User.mutedUntil) { $User.mutedUntil } else { $null }
    if ($muRaw) {
        $parsed = ConvertTo-UtcIsoAndMs $muRaw
        if ($parsed.ms -gt $nowMs) {
            return @{ muted = $true; mutedUntil = $parsed.iso; mutedUntilMs = $parsed.ms }
        }
    }
    return @{ muted = $false; mutedUntil = ""; mutedUntilMs = [int64]0 }
}

function Get-BanState {
    param($User)
    if (-not $User) {
        return @{ banned = $false; permanent = $false; bannedUntil = ""; bannedUntilMs = [int64]0; reasonText = "" }
    }
    $flagBan = ($User.PSObject.Properties.Name -contains "isBanned") -and [bool]$User.isBanned
    if (-not $flagBan) {
        return @{ banned = $false; permanent = $false; bannedUntil = ""; bannedUntilMs = [int64]0; reasonText = "" }
    }
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    if ($User.PSObject.Properties.Name -contains "bannedUntilMs" -and [int64]$User.bannedUntilMs -gt 0) {
        $buMs = [int64]$User.bannedUntilMs
        if ($buMs -gt $nowMs) {
            $buDt = [DateTimeOffset]::FromUnixTimeMilliseconds($buMs).UtcDateTime
            $buIso = $buDt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
            $wibStr = $buDt.AddHours(7).ToString("dd MMM yyyy HH:mm") + " WIB"
            return @{ banned = $true; permanent = $false; bannedUntil = $buIso; bannedUntilMs = $buMs; reasonText = "Akun kamu sedang terbanned hingga $wibStr!" }
        }
        return @{ banned = $false; permanent = $false; bannedUntil = ""; bannedUntilMs = [int64]0; reasonText = "" }
    }
    $buRaw = if ($User.PSObject.Properties.Name -contains "bannedUntil" -and $User.bannedUntil) { $User.bannedUntil } else { $null }
    if ($buRaw) {
        $parsed = ConvertTo-UtcIsoAndMs $buRaw
        if ($parsed.ms -gt 0) {
            if ($parsed.ms -gt $nowMs) {
                $buDt = [DateTimeOffset]::FromUnixTimeMilliseconds($parsed.ms).UtcDateTime
                $wibStr = $buDt.AddHours(7).ToString("dd MMM yyyy HH:mm") + " WIB"
                return @{ banned = $true; permanent = $false; bannedUntil = $parsed.iso; bannedUntilMs = $parsed.ms; reasonText = "Akun kamu sedang terbanned hingga $wibStr!" }
            }
            return @{ banned = $false; permanent = $false; bannedUntil = ""; bannedUntilMs = [int64]0; reasonText = "" }
        }
    }
    return @{ banned = $true; permanent = $true; bannedUntil = ""; bannedUntilMs = [int64]0; reasonText = "Akun ini telah terbanned selamanya dan tidak bisa digunakan!" }
}

function Test-IsUserBanned {
    param($User)
    $st = Get-BanState -User $User
    return [bool]$st.banned
}

function Test-IsDonor {
    param($Db, [string]$Username)
    if ([string]::IsNullOrWhiteSpace($Username)) { return $false }
    $low = $Username.Trim().ToLower()
    if ($Db.donors | Where-Object { $_.username.ToLower() -eq $low }) { return $true }
    $u = $Db.users | Where-Object { $_.username.ToLower() -eq $low } | Select-Object -First 1
    if ($u -and $u.isDonor) { return $true }
    return $false
}

function Test-IsCreator {
    param($Db, [string]$Username)
    if ([string]::IsNullOrWhiteSpace($Username)) { return $false }
    $low = $Username.Trim().ToLower()
    $builtInCreators = @("tuanbuas", "wandahbatubara", "keantk", "nasigang", "lutpahutanan", "juicebubir")
    if ($builtInCreators -contains $low) { return $true }
    if ($Db -and $Db.users) {
        $u = $Db.users | Where-Object { $_.username.ToLower() -eq $low } | Select-Object -First 1
        if ($u -and ($u.PSObject.Properties.Name -contains "isCreator") -and $u.isCreator) { return $true }
    }
    return $false
}

function Test-IsHelper {
    param($Db, [string]$Username)
    if ([string]::IsNullOrWhiteSpace($Username)) { return $false }
    $low = $Username.Trim().ToLower()
    if ($Db -and $Db.users) {
        $u = $Db.users | Where-Object { $_.username.ToLower() -eq $low } | Select-Object -First 1
        if ($u -and ($u.PSObject.Properties.Name -contains "isHelper") -and $u.isHelper) { return $true }
    }
    return $false
}

function Get-UserProfilePayload {
    param($Db, $User)
    $disp = if ($User.PSObject.Properties.Name -contains "displayName" -and $User.displayName) { [string]$User.displayName } else { [string]$User.username }
    $av = if ($User.PSObject.Properties.Name -contains "avatar" -and $User.avatar) { [string]$User.avatar } else { "" }
    $isAdm = if ($User.PSObject.Properties.Name -contains "isAdmin") { [bool]$User.isAdmin } else { $false }
    $isDon = Test-IsDonor -Db $Db -Username $User.username
    $isCre = Test-IsCreator -Db $Db -Username $User.username
    $isHlp = if ($User.PSObject.Properties.Name -contains "isHelper") { [bool]$User.isHelper } else { $false }
    $isVip = Test-IsVip -Db $Db -Username $User.username
    $banSt = Get-BanState -User $User
    $muteSt = Test-IsUserMuted -User $User
    $blocked = if ($User.PSObject.Properties.Name -contains "blockedUsers" -and $User.blockedUsers) { @($User.blockedUsers) } else { @() }
    return [PSCustomObject]@{
        username      = [string]$User.username
        displayName   = $disp
        avatar        = $av
        email         = [string]$User.email
        isAdmin       = $isAdm
        isDonor       = $isDon
        isCreator     = $isCre
        isHelper      = $isHlp
        isVip         = $isVip
        isBanned      = $banSt.banned
        bannedUntil   = $banSt.bannedUntil
        bannedUntilMs = $banSt.bannedUntilMs
        mutedUntil    = $muteSt.mutedUntil
        mutedUntilMs  = $muteSt.mutedUntilMs
        blockedUsers  = @($blocked)
    }
}

function Enrich-Testimonials {
    param($Db)
    $out = New-Object System.Collections.ArrayList
    foreach ($t in @($Db.testimonials)) {
        $uname = [string]$t.name
        $uObj = $Db.users | Where-Object { $_.username.ToLower() -eq $uname.ToLower() } | Select-Object -First 1
        if ($uObj -and (Test-IsUserBanned -User $uObj)) { continue }
        $muteSt = Test-IsUserMuted -User $uObj
        $disp = if ($uObj -and ($uObj.PSObject.Properties.Name -contains "displayName") -and $uObj.displayName) { [string]$uObj.displayName } else { $uname }
        $av = if ($uObj -and ($uObj.PSObject.Properties.Name -contains "avatar") -and $uObj.avatar) { [string]$uObj.avatar } else { "" }
        $isAdm = if ($uObj -and ($uObj.PSObject.Properties.Name -contains "isAdmin")) { [bool]$uObj.isAdmin } else { $false }
        $isD = Test-IsDonor -Db $Db -Username $uname
        $isC = Test-IsCreator -Db $Db -Username $uname
        $isH = if ($uObj -and ($uObj.PSObject.Properties.Name -contains "isHelper")) { [bool]$uObj.isHelper } else { $false }
        $isV = Test-IsVip -Db $Db -Username $uname
        $isP = if ($t.PSObject.Properties.Name -contains "isPinned") { [bool]$t.isPinned } else { $false }
        $tid = if ($t.PSObject.Properties.Name -contains "id" -and $t.id) { [string]$t.id } else { "" }
        $msgDisplay = if ($muteSt.muted) { "🔇 Akun ini sedang di-mute" } else { [string]$t.message }
        [void]$out.Add([PSCustomObject]@{
            id          = $tid
            username    = $uname
            name        = $disp
            displayName = $disp
            avatar      = $av
            message     = $msgDisplay
            isMuted     = $muteSt.muted
            isDonor     = $isD
            isAdmin     = $isAdm
            isCreator   = $isC
            isHelper    = $isH
            isVip       = $isV
            isPinned    = $isP
            createdAt   = $t.createdAt
        })
    }
    return @($out)
}

function Parse-AmountFromText {
    param(
        [string]$Text,
        [bool]$AllowBareNumber = $false
    )
    if ([string]::IsNullOrWhiteSpace($Text)) { return 0 }
    $t = ($Text -replace '[*_`~]', '') -replace '(\d)[,.]00\b', '$1'
    # Match "Rp 1.000", "IDR 50,000", "Rp10000", "sebesar 1.000", "Nominal: 5.000"
    if ($t -match '(?i)(?:rp\.?|idr|sebesar|nominal|amount|total)\s*[:=]?\s*([0-9][0-9.,]*)') {
        $numStr = ($Matches[1] -replace '[.,]', '')
        if ($numStr -match '^\d+$') { return [int64]$numStr }
    }
    # Match "1k", "5k", "10rb", "25ribu"
    if ($t -match '(?i)\b(\d+(?:[.,]\d+)?)\s*(k|rb|ribu)\b') {
        $base = [double]($Matches[1] -replace ',', '.')
        return [int64][Math]::Round($base * 1000)
    }
    if ($AllowBareNumber -and ($t -match '\b([0-9][0-9.,]{2,})\b')) {
        $numStr = ($Matches[1] -replace '[.,]', '')
        if ($numStr -match '^\d+$') { return [int64]$numStr }
    }
    return 0
}

function Parse-UsernameAndCleanMsg {
    param([string]$Text)
    if ([string]::IsNullOrWhiteSpace($Text)) {
        return @{ username = $null; email = $null; cleanMessage = "" }
    }
    $cleanInput = ($Text -replace '[*`]', '')
    $foundUser = $null
    $foundEmail = $null
    $clean = $cleanInput
    # Matches: "username: 123", "username:123", "username: kotakota", etc.
    if ($cleanInput -match '(?i)\b(?:username|user|akun)\s*[:=]\s*@?([a-zA-Z0-9_.-]{1,32})') {
        $foundUser = $Matches[1].Trim()
        $clean = ($clean -replace '(?i)\b(?:username|user|akun)\s*[:=]\s*@?[a-zA-Z0-9_.-]{1,32}', '')
    }
    # Matches: "email: nama@domain.com"
    if ($cleanInput -match '(?i)\bemail\s*[:=]\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})') {
        $foundEmail = $Matches[1].Trim()
        $clean = ($clean -replace '(?i)\bemail\s*[:=]\s*[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}', '')
    }
    $clean = ($clean -replace '_', '')
$clean = $clean.Trim(" ", "`t", "`r", "`n", "-", "|", ",", ":", '"', "'")
    return @{
        username     = $foundUser
        email        = $foundEmail
        cleanMessage = $clean
    }
}

function Forward-ToDiscordWebhook {
    param(
        [string]$WebhookUrl,
        [string]$RawJsonBody
    )
    if ([string]::IsNullOrWhiteSpace($WebhookUrl) -or -not $RawJsonBody) { return }
    try {
        $client = New-Object System.Net.Http.HttpClient
        $client.Timeout = [TimeSpan]::FromSeconds(10)
        $content = New-Object System.Net.Http.StringContent($RawJsonBody, [System.Text.Encoding]::UTF8, "application/json")
        $null = $client.PostAsync($WebhookUrl, $content).GetAwaiter().GetResult()
        $client.Dispose()
    } catch {
        Write-Host "[Tako->Discord] Forward gagal: $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

function Process-DonationPayload {
    param(
        [string]$RawBody,
        [bool]$AllowForwardToDiscord = $true
    )
    $cfg = Load-DonationConfig
    $minAmount = if ($cfg.minDonorAmount -and [int64]$cfg.minDonorAmount -ge 2000) { [int64]$cfg.minDonorAmount } else { 2000 }

    $payload = $null
    try { $payload = $RawBody | ConvertFrom-Json } catch { throw "Format JSON webhook tidak valid." }

    # Gather all text strings from Tako native format OR Discord webhook embed format
    $texts = New-Object System.Collections.ArrayList
    if ($payload.message) { [void]$texts.Add([string]$payload.message) }
    if ($payload.content) { [void]$texts.Add([string]$payload.content) }
    if ($payload.note) { [void]$texts.Add([string]$payload.note) }
    if ($payload.supporterName) { [void]$texts.Add([string]$payload.supporterName) }
    if ($payload.supporter_name) { [void]$texts.Add([string]$payload.supporter_name) }
    if ($payload.donor_name) { [void]$texts.Add([string]$payload.donor_name) }

    $txId = $null
    $amount = [int64]0
    $primaryMsg = ""

    # Tako.id official payment.success format: { event: "payment.success", data: { id, amount, price, relatedGiftId, ... } }
    if ($payload.data) {
        if ($payload.data.id) { $txId = [string]$payload.data.id }
        if ($payload.data.amount) { $amount = [int64]$payload.data.amount }
        elseif ($payload.data.price) { $amount = [int64]$payload.data.price }
        if ($payload.data.message) { $primaryMsg = [string]$payload.data.message; [void]$texts.Add($primaryMsg) }
        if ($payload.data.supporterName) { [void]$texts.Add([string]$payload.data.supporterName) }
        if ($payload.data.supporter -and $payload.data.supporter.name) { [void]$texts.Add([string]$payload.data.supporter.name) }

        # If Tako API Key is configured and relatedGiftId exists, fetch gift message from Tako API!
        if ($payload.data.relatedGiftId -and $cfg.takoApiKey) {
            try {
                $hc = New-Object System.Net.Http.HttpClient
                $hc.DefaultRequestHeaders.Add("Authorization", "Bearer $($cfg.takoApiKey)")
                $gResp = $hc.GetAsync("https://tako.id/api/v1/gift/$($payload.data.relatedGiftId)").GetAwaiter().GetResult()
                if ($gResp.IsSuccessStatusCode) {
                    $gJson = $gResp.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
                    if ($gJson.message) { $primaryMsg = [string]$gJson.message; [void]$texts.Add($primaryMsg) }
                    if ($gJson.data -and $gJson.data.message) { $primaryMsg = [string]$gJson.data.message; [void]$texts.Add($primaryMsg) }
                }
                $hc.Dispose()
            } catch {}
        }
    }

    if ($amount -le 0) {
        if ($payload.amount) { $amount = [int64]$payload.amount }
        elseif ($payload.nominal) { $amount = [int64]$payload.nominal }
        elseif ($payload.price) { $amount = [int64]$payload.price }
    }

    # Discord Webhook Embed format: embeds[].title, embeds[].description, embeds[].fields[], embeds[].footer.text
    if ($payload.embeds) {
        foreach ($emb in @($payload.embeds)) {
            if ($emb.title) { [void]$texts.Add([string]$emb.title) }
            if ($emb.description) {
                if (-not $primaryMsg) { $primaryMsg = [string]$emb.description }
                [void]$texts.Add([string]$emb.description)
            }
            if ($emb.author -and $emb.author.name) { [void]$texts.Add([string]$emb.author.name) }
            if ($emb.footer -and $emb.footer.text) { [void]$texts.Add([string]$emb.footer.text) }
            if ($emb.fields) {
                foreach ($fld in @($emb.fields)) {
                    if ($fld.name -and $fld.value) {
                        [void]$texts.Add("$($fld.name): $($fld.value)")
                    } elseif ($fld.value) {
                        [void]$texts.Add([string]$fld.value)
                    }
                    if ($amount -le 0 -and $fld.name -and ($fld.name -match '(?i)nominal|amount|jumlah|harga|total|gift|nilai|donasi') -and $fld.value) {
                        $amount = Parse-AmountFromText -Text ([string]$fld.value) -AllowBareNumber $true
                    }
                    if ($fld.name -and $fld.name -match '(?i)pesan|message|komentar|dukungan|note' -and $fld.value) {
                        $primaryMsg = [string]$fld.value
                    }
                }
            }
        }
    }

    $joined = ($texts -join "`n")
    if ($amount -le 0) {
        $amount = Parse-AmountFromText $joined
    }
    if (-not $primaryMsg) {
        $primaryMsg = $joined
    }

    $parsed = Parse-UsernameAndCleanMsg $joined
    $targetUser = $parsed.username
    $targetEmail = $parsed.email
    $cleanMsg = (Parse-UsernameAndCleanMsg $primaryMsg).cleanMessage

    if (-not $targetUser -and $targetEmail) {
        $dbTmp = Load-Database
        $byEmail = $dbTmp.users | Where-Object { $_.email -and ($_.email.ToLower() -eq $targetEmail.ToLower()) } | Select-Object -First 1
        if ($byEmail) { $targetUser = $byEmail.username }
    }

    # Forward to user's real Discord Webhook if this came in as Discord-formatted proxy OR native Tako event
    if ($AllowForwardToDiscord -and $cfg.discordWebhookUrl) {
        if ($payload.embeds -or $payload.content) {
            Forward-ToDiscordWebhook -WebhookUrl $cfg.discordWebhookUrl -RawJsonBody $RawBody
        } else {
            $uLabel = if ($targetUser) { $targetUser } else { "Supporter" }
            $fwdJson = @{
                content = "💛 **Donasi Tako Masuk!** Nominal: **Rp $amount** | Akun: **$uLabel** | Pesan: $primaryMsg"
            } | ConvertTo-Json -Compress
            Forward-ToDiscordWebhook -WebhookUrl $cfg.discordWebhookUrl -RawJsonBody $fwdJson
        }
    }

    if (-not $targetUser) {
        return [PSCustomObject]@{
            ok      = $true
            granted = $false
            reason  = "Tidak ditemukan format 'username: namauser' di pesan donasi."
            amount  = $amount
        }
    }

    if ($amount -lt $minAmount) {
        return [PSCustomObject]@{
            ok       = $true
            granted  = $false
            reason   = "Nominal Rp $amount di bawah minimal donatur (Rp $minAmount)."
            username = $targetUser
            amount   = $amount
        }
    }

    $db = Load-Database
    if ($txId -and ($db.processedTx -contains $txId)) {
        return [PSCustomObject]@{ ok = $true; granted = $false; reason = "Transaksi sudah diproses sebelumnya."; username = $targetUser; amount = $amount }
    }
    if ($txId) { [void]$db.processedTx.Add($txId) }

    $nowIso = (Get-Date).ToUniversalTime().ToString("o")
    $existingDonor = $db.donors | Where-Object { $_.username.ToLower() -eq $targetUser.ToLower() } | Select-Object -First 1
    if ($existingDonor) {
        $existingDonor.totalDonated = [int64]$existingDonor.totalDonated + $amount
        $existingDonor.lastAmount = $amount
        $existingDonor.updatedAt = $nowIso
    } else {
        [void]$db.donors.Add([PSCustomObject]@{
            username     = $targetUser
            totalDonated = $amount
            lastAmount   = $amount
            updatedAt    = $nowIso
        })
    }

    # Also update registered user account if present
    $regUser = $db.users | Where-Object { $_.username.ToLower() -eq $targetUser.ToLower() } | Select-Object -First 1
    $canonicalName = if ($regUser) { $regUser.username } else { $targetUser }
    if ($regUser) {
        if (-not ($regUser.PSObject.Properties.Name -contains "isDonor")) {
            $regUser | Add-Member -NotePropertyName isDonor -NotePropertyValue $true -Force
        } else {
            $regUser.isDonor = $true
        }
        $prevTot = if ($regUser.PSObject.Properties.Name -contains "totalDonated" -and $regUser.totalDonated) { [int64]$regUser.totalDonated } else { 0 }
        $regUser | Add-Member -NotePropertyName totalDonated -NotePropertyValue ($prevTot + $amount) -Force
    }

    # Donation notifications are no longer posted to the public testimonial feed.
    # They are delivered automatically to the Admin/Helper chat inbox (thread of the donor).
    $donAmountText = ("Rp " + $amount.ToString("N0", [System.Globalization.CultureInfo]::GetCultureInfo("id-ID")))
    $donText = "💛 Donasi masuk: " + $donAmountText
    if ($cleanMsg -and $cleanMsg.Length -ge 2) {
        if ($cleanMsg.Length -gt 240) { $cleanMsg = $cleanMsg.Substring(0, 240) }
        $donText = $donText + " — " + $cleanMsg
    }
    if ($donText.Length -gt 1000) { $donText = $donText.Substring(0, 1000) }
    [void]$db.supportMessages.Add([PSCustomObject]@{
        id = ("sm_" + [Guid]::NewGuid().ToString("N").Substring(0, 12))
        username = $canonicalName
        userId = if ($regUser) { [string]$regUser.id } else { "" }
        senderRole = "user"
        senderName = $canonicalName
        senderUsername = $canonicalName
        message = $donText
        createdAt = $nowIso
        readByStaff = $false
        readByUser = $true
    })

    Save-Database -Db $db
    Write-Host "[Donatur] Badge DONATUR aktif untuk '$canonicalName' (Rp $amount)!" -ForegroundColor Yellow

    return [PSCustomObject]@{
        ok           = $true
        granted      = $true
        username     = $canonicalName
        amount       = $amount
        cleanMessage = $cleanMsg
        testimonials = @(Enrich-Testimonials -Db $db)
    }
}

$script:LastDiscordSyncUtc = [DateTime]::MinValue

function Sync-DiscordChannelDonations {
    $cfg = Load-DonationConfig
    $botTok = ([string]$cfg.discordBotToken).Trim().Trim('"').Trim("'")
    if ($botTok -match '^Bot\s+(.+)$') { $botTok = $Matches[1].Trim() }
    if (-not $botTok) {
        return [PSCustomObject]@{
            ok     = $false
            synced = 0
            error  = "discordBotToken belum diisi di data\config.json / Manage Server."
        }
    }

    # Auto-detect Channel ID directly from the Discord Webhook URL if not set yet!
    if (-not $cfg.discordChannelId -and $cfg.discordWebhookUrl) {
        try {
            $whClient = New-Object System.Net.Http.HttpClient
            $whClient.Timeout = [TimeSpan]::FromSeconds(8)
            $whClient.DefaultRequestHeaders.Add("User-Agent", "DiscordBot (https://ali-studio.local, 1.0)")
            $whResp = $whClient.GetAsync($cfg.discordWebhookUrl).GetAwaiter().GetResult()
            if ($whResp.IsSuccessStatusCode) {
                $whMeta = $whResp.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
                if ($whMeta.channel_id) {
                    $cfg | Add-Member -NotePropertyName discordChannelId -NotePropertyValue ([string]$whMeta.channel_id) -Force
                    [System.IO.File]::WriteAllText($ConfigFile, ($cfg | ConvertTo-Json -Depth 5), [System.Text.Encoding]::UTF8)
                    Write-Host "[Discord] Channel ID terdeteksi otomatis dari Webhook: $($whMeta.channel_id)" -ForegroundColor Green
                }
            }
            $whClient.Dispose()
        } catch {}
    }

    if (-not $cfg.discordChannelId) {
        return [PSCustomObject]@{
            ok     = $false
            synced = 0
            error  = "Channel ID belum terisi. Paste link channel Discord (klik kanan channel -> Copy Link) atau isi Channel ID-nya."
        }
    }

    $hc = New-Object System.Net.Http.HttpClient
    $hc.Timeout = [TimeSpan]::FromSeconds(12)
    $hc.DefaultRequestHeaders.Add("User-Agent", "DiscordBot (https://ali-studio.local, 1.0)")
    $hc.DefaultRequestHeaders.Add("Authorization", "Bot $botTok")
    try {
        $resp = $hc.GetAsync("https://discord.com/api/v10/channels/$($cfg.discordChannelId)/messages?limit=25").GetAwaiter().GetResult()
        $respBody = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        if (-not $resp.IsSuccessStatusCode) {
            $code = [int]$resp.StatusCode
            $detail = ""
            try {
                $ej = $respBody | ConvertFrom-Json
                if ($ej.message) { $detail = " ($($ej.code): $($ej.message))" }
            } catch {
                if ($respBody -and $respBody.Length -lt 160) { $detail = " ($respBody)" }
            }
            if ($code -eq 403) {
                throw "Gagal membaca channel Discord (HTTP 403)$detail. Pastikan Bot sudah di-invite ke server Discord tersebut dan punya izin 'View Channel' + 'Read Message History' di channel itu."
            }
            throw "Gagal membaca channel Discord (HTTP $code)$detail."
        }
        $msgs = $respBody | ConvertFrom-Json
        $grantedCount = 0
        $grantedUsers = New-Object System.Collections.ArrayList
        $lastSummary = ""
        foreach ($m in @($msgs)) {
            $db = Load-Database
            $already = ($m.id -and ($db.processedTx -contains ("dc_" + $m.id)))
            $fakePayload = [PSCustomObject]@{
                data    = [PSCustomObject]@{ id = ("dc_" + $m.id) }
                content = $m.content
                embeds  = $m.embeds
            } | ConvertTo-Json -Depth 10 -Compress
            if (-not $lastSummary) {
                $embCnt = if ($m.embeds) { @($m.embeds).Count } else { 0 }
                $embDesc = if ($embCnt -gt 0) { (@($m.embeds) | ForEach-Object { "$($_.title) $($_.description)" }) -join " " } else { "" }
                $lastSummary = ("content='" + [string]$m.content + "' embeds=" + $embCnt + " '" + $embDesc + "'").Trim()
                if ($lastSummary.Length -gt 140) { $lastSummary = $lastSummary.Substring(0, 140) + "..." }
            }
            if ($already) { continue }
            $res = Process-DonationPayload -RawBody $fakePayload -AllowForwardToDiscord $false
            Write-Host "[Discord Sync] msg=$($m.id) granted=$($res.granted) user=$($res.username) amount=$($res.amount) reason=$($res.reason)" -ForegroundColor Gray
            if ($res.granted) {
                $grantedCount++
                [void]$grantedUsers.Add($res.username)
            }
        }
        $script:LastDiscordSyncUtc = [DateTime]::UtcNow
        return [PSCustomObject]@{
            ok            = $true
            synced        = $grantedCount
            totalMessages = @($msgs).Count
            grantedUsers  = @($grantedUsers)
            lastPreview   = $lastSummary
        }
    } finally {
        $hc.Dispose()
    }
}

function Get-SaltedHash {
    param([string]$Password, [string]$Salt)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes("${Salt}:${Password}")
        $hashBytes = $sha.ComputeHash($bytes)
        return ([System.BitConverter]::ToString($hashBytes) -replace '-', '').ToLower()
    } finally {
        $sha.Dispose()
    }
}

function New-RandomToken {
    return ([Guid]::NewGuid().ToString("N") + [Guid]::NewGuid().ToString("N"))
}

function Get-RequestToken {
    param($Req)
    if ($Req.Headers -and $Req.Headers.ContainsKey("authorization")) {
        $auth = $Req.Headers["authorization"]
        if ($auth -match '^Bearer\s+(.+)$') {
            return $Matches[1].Trim()
        }
    }
    return $null
}

function Get-SessionUser {
    param($Req)
    $tok = Get-RequestToken $Req
    if (-not $tok) { return $null }
    $db = Load-Database
    $sess = $db.sessions | Where-Object { $_.token -eq $tok } | Select-Object -First 1
    if (-not $sess) { return $null }
    $usr = $db.users | Where-Object { $_.username -eq $sess.username } | Select-Object -First 1
    if ($usr -and ($usr.PSObject.Properties.Name -contains "isBanned") -and [bool]$usr.isBanned) {
        return $null
    }
    return $usr
}

function Invoke-AutoSyncDonationsThrottled {
    param([int]$CooldownSeconds = 3)
    if (([DateTime]::UtcNow - $script:LastDiscordSyncUtc).TotalSeconds -ge $CooldownSeconds) {
        try {
            $cfgCheck = Load-DonationConfig
            if ($cfgCheck.discordBotToken -and $cfgCheck.discordChannelId) {
                $null = Sync-DiscordChannelDonations
            } else {
                $script:LastDiscordSyncUtc = [DateTime]::UtcNow
            }
        } catch {
            $script:LastDiscordSyncUtc = [DateTime]::UtcNow
        }
    }
}

$endpoint = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, $Port)
$listener = New-Object System.Net.Sockets.TcpListener($endpoint)
try {
    $listener.Start()
    $bindMode = "0.0.0.0 (Publik & Lokal)"
} catch {
    $endpoint = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Loopback, $Port)
    $listener = New-Object System.Net.Sockets.TcpListener($endpoint)
    $listener.Start()
    $bindMode = "127.0.0.1 (Lokal)"
}

# Initialize database.json and config.json on startup
$null = Load-Database
$null = Load-DonationConfig

Write-Host "====================================================" -ForegroundColor Cyan
Write-Host "  Website ALI + AutoClip Studio - Server Aktif!" -ForegroundColor Green
Write-Host "  Mode Listen : $bindMode" -ForegroundColor Gray
Write-Host "  Buka lokal  : http://localhost:$Port/" -ForegroundColor Yellow
Write-Host "  AutoClip    : http://localhost:$Port/autoclip.html" -ForegroundColor Yellow
Write-Host "  Database    : $DbFile" -ForegroundColor Gray
Write-Host "  Tekan Ctrl+C untuk berhenti." -ForegroundColor Gray
Write-Host "====================================================" -ForegroundColor Cyan

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        try {
            $stream = $client.GetStream()
            $req = Read-HttpRequest -Stream $stream
            if (-not $req) { continue }

            $path = $req.Path
            if ($path.Length -gt 1 -and $path.EndsWith('/')) { $path = $path.TrimEnd('/') }

            if ($req.Method -eq "OPTIONS") {
                Send-HttpResponse -Stream $stream -StatusCode 204 -StatusText "No Content" -ContentType "text/plain" -BodyBytes ([byte[]]@())
                continue
            }

            if ($path -eq "/" -or $path -eq "/index.html") {
                $mainIndex = Join-Path $MainSiteDir "index.html"
                if (Test-Path $mainIndex) {
                    Send-File -Stream $stream -FilePath $mainIndex -ContentType "text/html; charset=utf-8"
                } else {
                    Send-File -Stream $stream -FilePath (Join-Path $MainSiteDir "autoclip.html") -ContentType "text/html; charset=utf-8"
                }
            } elseif ($path -eq "/autoclip.html" -or $path -eq "/autoclip" -or $path -eq "/autoclip/html" -or $path -eq "/autoclip/") {
                Send-File -Stream $stream -FilePath (Join-Path $MainSiteDir "autoclip.html") -ContentType "text/html; charset=utf-8"
            } elseif ($path -eq "/css/autoclip.css" -or $path -eq "/styles.css" -or $path -eq "/autoclip/styles.css") {
                Send-File -Stream $stream -FilePath (Join-Path $MainSiteDir "css\autoclip.css") -ContentType "text/css; charset=utf-8"
            } elseif ($path -eq "/js/autoclip.js" -or $path -eq "/app.js" -or $path -eq "/autoclip/app.js") {
                Send-File -Stream $stream -FilePath (Join-Path $MainSiteDir "js\autoclip.js") -ContentType "application/javascript; charset=utf-8"
            } elseif ($path -eq "/api/auth/register" -and $req.Method -eq "POST") {
                $body = $req.Body | ConvertFrom-Json
                $u = ([string]$body.username).Trim().TrimStart('@').Trim()
                $e = ([string]$body.email).Trim()
                $p = [string]$body.password
                if (-not $u -or -not $e -or -not $p) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Semua kolom harus diisi dulu ya!" }) -StatusCode 400
                    continue
                }
                if ($u -notmatch '^[a-zA-Z0-9_.-]{3,24}$') {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Username harus 3-24 karakter (hanya huruf, angka, titik, _ atau -, tanpa spasi)!" }) -StatusCode 400
                    continue
                }
                if ($e -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Format email tidak valid!" }) -StatusCode 400
                    continue
                }
                if ($p.Length -lt 6) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Password minimal 6 karakter." }) -StatusCode 400
                    continue
                }

                $db = Load-Database
                $clientIp = Get-ClientIp -Client $client -Headers $req.Headers
                $uLow = $u.ToLower()
                $uCanon = ($uLow -replace '[^a-z0-9]', '')
                $dupUser = $db.users | Where-Object {
                    $exLow = ([string]$_.username).Trim().ToLower()
                    $exCanon = ($exLow -replace '[^a-z0-9]', '')
                    ($exLow -eq $uLow) -or ($uCanon -and ($exCanon -eq $uCanon))
                } | Select-Object -First 1
                if ($dupUser -or $uCanon -in @("admin", "administrator", "botali", "system", "owner")) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; duplicateUsername = $true; error = "Username '$u' sudah dipakai akun lain! Tidak bisa double user, silakan pakai username berbeda." }) -StatusCode 409
                    continue
                }
                if ($db.users | Where-Object { $_.email.ToLower() -eq $e.ToLower() }) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; duplicateEmail = $true; error = "Email sudah terdaftar di database!" }) -StatusCode 409
                    continue
                }

                $salt = [Guid]::NewGuid().ToString("N").Substring(0, 12)
                $hash = Get-SaltedHash -Password $p -Salt $salt
                $token = New-RandomToken
                $nowIso = (Get-Date).ToUniversalTime().ToString("o")

                $newUser = [PSCustomObject]@{
                    id           = [Guid]::NewGuid().ToString("N").Substring(0, 12)
                    username     = $u
                    displayName  = $u
                    avatar       = ""
                    email        = $e
                    salt         = $salt
                    passwordHash = $hash
                    isAdmin      = $false
                    isHelper     = $false
                    isDonor      = $false
                    isCreator    = $false
                    isVip        = $false
                    isBanned     = $false
                    mutedUntil   = ""
                    blockedUsers = @()
                    totalDonated = 0
                    registeredIp = $clientIp
                    createdAt    = $nowIso
                }
                $newSession = [PSCustomObject]@{
                    token     = $token
                    username  = $u
                    createdAt = $nowIso
                }

                [void]$db.users.Add($newUser)
                [void]$db.sessions.Add($newSession)
                Save-Database -Db $db

                $prof = Get-UserProfilePayload -Db $db -User $newUser
                Write-Host "[Auth] Akun baru terdaftar: $u ($e) IP: $clientIp" -ForegroundColor Green
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    token        = $token
                    username     = $prof.username
                    displayName  = $prof.displayName
                    avatar       = $prof.avatar
                    email        = $prof.email
                    isAdmin      = $prof.isAdmin
                    isDonor      = $prof.isDonor
                    isCreator    = $prof.isCreator
                    isHelper     = $prof.isHelper
                    isVip        = $prof.isVip
                    isBanned     = $prof.isBanned
                    mutedUntil   = $prof.mutedUntil
                    mutedUntilMs = $prof.mutedUntilMs
                    blockedUsers = $prof.blockedUsers
                })
            } elseif ($path -eq "/api/auth/login" -and $req.Method -eq "POST") {
                $body = $req.Body | ConvertFrom-Json
                $u = ([string]$body.username).Trim()
                $p = [string]$body.password
                if (-not $u -or -not $p) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Username dan password wajib diisi!" }) -StatusCode 400
                    continue
                }

                $db = Load-Database
                $clientIp = Get-ClientIp -Client $client -Headers $req.Headers
                $found = $db.users | Where-Object { $_.username.ToLower() -eq $u.ToLower() -or $_.email.ToLower() -eq $u.ToLower() } | Select-Object -First 1
                if (-not $found) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akun belum terdaftar di database!" }) -StatusCode 401
                    continue
                }
                $banSt = Get-BanState -User $found
                if ($banSt.banned) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{
                        ok            = $false
                        banned        = $true
                        permanent     = $banSt.permanent
                        bannedUntil   = $banSt.bannedUntil
                        bannedUntilMs = $banSt.bannedUntilMs
                        error         = $banSt.reasonText
                    }) -StatusCode 403
                    continue
                }

                $checkHash = Get-SaltedHash -Password $p -Salt $found.salt
                if ($checkHash -ne $found.passwordHash) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Password salah!" }) -StatusCode 401
                    continue
                }

                if (-not ($found.PSObject.Properties.Name -contains "registeredIp") -or -not $found.registeredIp) {
                    $found | Add-Member -NotePropertyName registeredIp -NotePropertyValue $clientIp -Force
                }
                $found | Add-Member -NotePropertyName lastLoginIp -NotePropertyValue $clientIp -Force

                $token = New-RandomToken
                $nowIso = (Get-Date).ToUniversalTime().ToString("o")
                [void]$db.sessions.Add([PSCustomObject]@{
                    token     = $token
                    username  = $found.username
                    createdAt = $nowIso
                })
                if ($db.sessions.Count -gt 200) {
                    $db.sessions = To-ArrayList ($db.sessions | Select-Object -Last 200)
                }
                Save-Database -Db $db

                $prof = Get-UserProfilePayload -Db $db -User $found
                Write-Host "[Auth] User login: $($found.username) (Admin=$($prof.isAdmin)) IP=$clientIp" -ForegroundColor Cyan
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    token        = $token
                    username     = $prof.username
                    displayName  = $prof.displayName
                    avatar       = $prof.avatar
                    email        = $prof.email
                    isAdmin      = $prof.isAdmin
                    isDonor      = $prof.isDonor
                    isCreator    = $prof.isCreator
                    isHelper     = $prof.isHelper
                    isVip        = $prof.isVip
                    isBanned     = $prof.isBanned
                    mutedUntil   = $prof.mutedUntil
                    mutedUntilMs = $prof.mutedUntilMs
                    blockedUsers = $prof.blockedUsers
                })
            } elseif ($path -eq "/api/auth/me") {
                Invoke-AutoSyncDonationsThrottled -CooldownSeconds 3
                $tok = Get-RequestToken $req
                $db = Load-Database
                $sess = if ($tok) { $db.sessions | Where-Object { $_.token -eq $tok } | Select-Object -First 1 } else { $null }
                $rawUsr = if ($sess) { $db.users | Where-Object { $_.username -eq $sess.username } | Select-Object -First 1 } else { $null }
                $banStMe = if ($rawUsr) { Get-BanState -User $rawUsr } else { @{ banned = $false } }
                if ($rawUsr -and $banStMe.banned) {
                    $db.sessions = To-ArrayList ($db.sessions | Where-Object { $_.username.ToLower() -ne $rawUsr.username.ToLower() })
                    Save-Database -Db $db
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{
                        ok            = $false
                        authenticated = $false
                        banned        = $true
                        permanent     = $banStMe.permanent
                        bannedUntil   = $banStMe.bannedUntil
                        bannedUntilMs = $banStMe.bannedUntilMs
                        error         = $banStMe.reasonText
                    }) -StatusCode 403
                    continue
                }
                if (-not $rawUsr) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; authenticated = $false }) -StatusCode 401
                    continue
                }
                $prof = Get-UserProfilePayload -Db $db -User $rawUsr
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok            = $true
                    authenticated = $true
                    username      = $prof.username
                    displayName   = $prof.displayName
                    avatar        = $prof.avatar
                    email         = $prof.email
                    isAdmin       = $prof.isAdmin
                    isDonor       = $prof.isDonor
                    isCreator     = $prof.isCreator
                    isHelper      = $prof.isHelper
                    isVip         = $prof.isVip
                    isBanned      = $prof.isBanned
                    mutedUntil    = $prof.mutedUntil
                    mutedUntilMs  = $prof.mutedUntilMs
                    blockedUsers  = $prof.blockedUsers
                })
            } elseif ($path -eq "/api/account/profile" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Silakan login dulu." }) -StatusCode 401
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $newDisplay = ([string]$body.displayName).Trim()
                if (-not $newDisplay -or $newDisplay.Length -gt 32) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Nama profile harus 1 sampai 32 karakter." }) -StatusCode 400
                    continue
                }

                $db = Load-Database
                $target = $db.users | Where-Object { $_.username -eq $usr.username } | Select-Object -First 1
                $target | Add-Member -NotePropertyName displayName -NotePropertyValue $newDisplay -Force

                if ($body.PSObject.Properties.Name -contains "avatar") {
                    $av = [string]$body.avatar
                    if ($av -eq "" -or ($av -match '^data:image\/(png|jpeg|jpg|webp|gif);base64,' -and $av.Length -le 450000)) {
                        $target | Add-Member -NotePropertyName avatar -NotePropertyValue $av -Force
                    } elseif ($av.Length -gt 450000) {
                        Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Ukuran foto profile terlalu besar." }) -StatusCode 400
                        continue
                    }
                }

                Save-Database -Db $db
                $prof = Get-UserProfilePayload -Db $db -User $target
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    username     = $prof.username
                    displayName  = $prof.displayName
                    avatar       = $prof.avatar
                    email        = $prof.email
                    isAdmin      = $prof.isAdmin
                    isDonor      = $prof.isDonor
                    isCreator    = $prof.isCreator
                    isHelper     = $prof.isHelper
                    isVip        = $prof.isVip
                    mutedUntil   = $prof.mutedUntil
                    blockedUsers = $prof.blockedUsers
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/account/block" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Silakan login dulu." }) -StatusCode 401
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $targetUser = ([string]$body.targetUsername).Trim().ToLower()
                $wantBlock = if ($body.PSObject.Properties.Name -contains "block") { [bool]$body.block } else { $true }
                if (-not $targetUser) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Target username tidak valid." }) -StatusCode 400
                    continue
                }
                if ($targetUser -eq $usr.username.ToLower()) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Tidak bisa memblokir akun sendiri." }) -StatusCode 400
                    continue
                }
                $db = Load-Database
                $me = $db.users | Where-Object { $_.username -eq $usr.username } | Select-Object -First 1
                $curBlocked = New-Object System.Collections.ArrayList
                if ($me.PSObject.Properties.Name -contains "blockedUsers" -and $me.blockedUsers) {
                    foreach ($bu in @($me.blockedUsers)) {
                        $bLow = ([string]$bu).Trim().ToLower()
                        if ($bLow -and ($curBlocked -notcontains $bLow)) { [void]$curBlocked.Add($bLow) }
                    }
                }
                if ($wantBlock) {
                    if ($curBlocked -notcontains $targetUser) { [void]$curBlocked.Add($targetUser) }
                } else {
                    $curBlocked = To-ArrayList ($curBlocked | Where-Object { $_ -ne $targetUser })
                }
                $me | Add-Member -NotePropertyName blockedUsers -NotePropertyValue @($curBlocked) -Force
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    blockedUsers = @($curBlocked)
                })
            } elseif ($path -eq "/api/account/password" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Silakan login dulu." }) -StatusCode 401
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $oldPass = [string]$body.oldPassword
                $newPass = [string]$body.newPassword
                if (-not $oldPass -or -not $newPass) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Password lama dan password baru wajib diisi." }) -StatusCode 400
                    continue
                }
                if ($newPass.Length -lt 6) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Password baru minimal 6 karakter." }) -StatusCode 400
                    continue
                }
                $db = Load-Database
                $target = $db.users | Where-Object { $_.username -eq $usr.username } | Select-Object -First 1
                if ((Get-SaltedHash -Password $oldPass -Salt $target.salt) -ne $target.passwordHash) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Password lama salah!" }) -StatusCode 401
                    continue
                }
                $newSalt = [Guid]::NewGuid().ToString("N").Substring(0, 12)
                $target.salt = $newSalt
                $target.passwordHash = Get-SaltedHash -Password $newPass -Salt $newSalt
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $true; message = "Password berhasil diganti!" })
            } elseif ($path -eq "/api/admin/users" -and $req.Method -eq "GET") {
                $usr = Get-SessionUser $req
                $callerAdm = [bool]($usr -and ($usr.PSObject.Properties.Name -contains "isAdmin") -and $usr.isAdmin)
                $callerHlp = [bool]($usr -and ($usr.PSObject.Properties.Name -contains "isHelper") -and $usr.isHelper)
                if (-not $usr -or (-not $callerAdm -and -not $callerHlp)) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin / Helper." }) -StatusCode 403
                    continue
                }
                $db = Load-Database
                $cfg = Load-DonationConfig
                $list = New-Object System.Collections.ArrayList
                foreach ($uItem in @($db.users)) {
                    $disp = if ($uItem.PSObject.Properties.Name -contains "displayName" -and $uItem.displayName) { [string]$uItem.displayName } else { [string]$uItem.username }
                    $av = if ($uItem.PSObject.Properties.Name -contains "avatar" -and $uItem.avatar) { [string]$uItem.avatar } else { "" }
                    $ipStr = if ($callerAdm) {
                        if ($uItem.PSObject.Properties.Name -contains "registeredIp" -and $uItem.registeredIp) { [string]$uItem.registeredIp } else { "127.0.0.1" }
                    } else { "(Admin Only)" }
                    $isAdm = if ($uItem.PSObject.Properties.Name -contains "isAdmin") { [bool]$uItem.isAdmin } else { $false }
                    $isHlp = if ($uItem.PSObject.Properties.Name -contains "isHelper") { [bool]$uItem.isHelper } else { $false }
                    $isDon = Test-IsDonor -Db $db -Username $uItem.username
                    $isCre = Test-IsCreator -Db $db -Username $uItem.username
                    $isVip = Test-IsVip -Db $db -Username $uItem.username
                    $banStItem = Get-BanState -User $uItem
                    $muteSt = Test-IsUserMuted -User $uItem
                    [void]$list.Add([PSCustomObject]@{
                        id              = $uItem.id
                        username        = $uItem.username
                        displayName     = $disp
                        avatar          = $av
                        passwordDisplay = "•••••••• (SHA-256)"
                        email           = if ($callerAdm) { $uItem.email } else { "(Admin Only)" }
                        createdAt       = $uItem.createdAt
                        registeredIp    = $ipStr
                        isAdmin         = $isAdm
                        isHelper        = $isHlp
                        isDonor         = $isDon
                        isCreator       = $isCre
                        isVip           = $isVip
                        isBanned        = $banStItem.banned
                        bannedUntil     = $banStItem.bannedUntil
                        bannedUntilMs   = $banStItem.bannedUntilMs
                        mutedUntil      = $muteSt.mutedUntil
                        mutedUntilMs    = $muteSt.mutedUntilMs
                    })
                }
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok             = $true
                    users          = @($list)
                    viewerIsAdmin  = $callerAdm
                    viewerIsHelper = $callerHlp
                    discordBotSet  = if ($callerAdm) { [bool]($cfg.discordBotToken -and $cfg.discordChannelId) } else { $false }
                    discordChannel = if ($callerAdm) { [string]$cfg.discordChannelId } else { "" }
                })
            } elseif ($path -eq "/api/admin/user/badge" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                $callerAdm = [bool]($usr -and ($usr.PSObject.Properties.Name -contains "isAdmin") -and $usr.isAdmin)
                $callerHlp = [bool]($usr -and ($usr.PSObject.Properties.Name -contains "isHelper") -and $usr.isHelper)
                if (-not $usr -or (-not $callerAdm -and -not $callerHlp)) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin / Helper." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $targetName = ([string]$body.username).Trim()
                $grant = [bool]$body.grant
                $badgeType = if ($body.PSObject.Properties.Name -contains "badgeType" -and $body.badgeType) { ([string]$body.badgeType).Trim().ToLower() } else { "donor" }
                $db = Load-Database
                $target = $db.users | Where-Object { $_.username.ToLower() -eq $targetName.ToLower() } | Select-Object -First 1
                if (-not $target) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akun tidak ditemukan." }) -StatusCode 404
                    continue
                }
                $targetIsAdm = ($target.PSObject.Properties.Name -contains "isAdmin") -and [bool]$target.isAdmin
                if (-not $callerAdm -and ($targetIsAdm -or $target.username.ToLower() -eq "aliluther")) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Helper tidak dapat memberi aksi kepada akun Admin!" }) -StatusCode 403
                    continue
                }
                if ($badgeType -eq "helper") {
                    if (-not $callerAdm) {
                        Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Role Helper hanya dapat diatur oleh Admin!" }) -StatusCode 403
                        continue
                    }
                    if ($target.username.ToLower() -eq "aliluther") {
                        Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Role akun Admin utama tidak bisa diubah." }) -StatusCode 400
                        continue
                    }
                    $target | Add-Member -NotePropertyName isHelper -NotePropertyValue $grant -Force
                } elseif ($badgeType -eq "creator") {
                    $target | Add-Member -NotePropertyName isCreator -NotePropertyValue $grant -Force
                } elseif ($badgeType -eq "vip") {
                    $target | Add-Member -NotePropertyName isVip -NotePropertyValue $grant -Force
                } else {
                    $target | Add-Member -NotePropertyName isDonor -NotePropertyValue $grant -Force
                    if ($grant) {
                        if (-not ($db.donors | Where-Object { $_.username.ToLower() -eq $target.username.ToLower() })) {
                            [void]$db.donors.Add([PSCustomObject]@{
                                username     = $target.username
                                totalDonated = 2000
                                lastAmount   = 2000
                                updatedAt    = (Get-Date).ToUniversalTime().ToString("o")
                            })
                        }
                    } else {
                        $db.donors = To-ArrayList ($db.donors | Where-Object { $_.username.ToLower() -ne $target.username.ToLower() })
                    }
                }
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    username     = $target.username
                    badgeType    = $badgeType
                    grant        = $grant
                    isDonor      = (Test-IsDonor -Db $db -Username $target.username)
                    isHelper     = [bool](($target.PSObject.Properties.Name -contains "isHelper") -and $target.isHelper)
                    isCreator    = (Test-IsCreator -Db $db -Username $target.username)
                    isVip        = (Test-IsVip -Db $db -Username $target.username)
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/admin/user/mute" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                $callerAdm = [bool]($usr -and ($usr.PSObject.Properties.Name -contains "isAdmin") -and $usr.isAdmin)
                $callerHlp = [bool]($usr -and ($usr.PSObject.Properties.Name -contains "isHelper") -and $usr.isHelper)
                if (-not $usr -or (-not $callerAdm -and -not $callerHlp)) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin / Helper." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $targetName = ([string]$body.username).Trim()
                $durKey = if ($body.duration) { ([string]$body.duration).Trim().ToLower() } else { "24h" }
                $db = Load-Database
                $target = $db.users | Where-Object { $_.username.ToLower() -eq $targetName.ToLower() } | Select-Object -First 1
                if (-not $target) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akun tidak ditemukan." }) -StatusCode 404
                    continue
                }
                $targetIsAdm = ($target.PSObject.Properties.Name -contains "isAdmin") -and [bool]$target.isAdmin
                if ($target.username.ToLower() -eq "aliluther" -or $target.username.ToLower() -eq $usr.username.ToLower() -or (-not $callerAdm -and $targetIsAdm)) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Tidak dapat me-mute akun tersebut!" }) -StatusCode 403
                    continue
                }
                $newMutedUntil = ""
                $newMutedUntilMs = [int64]0
                if ($durKey -eq "24h") {
                    $dt = [DateTime]::UtcNow.AddHours(24)
                    $newMutedUntil = $dt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                    $newMutedUntilMs = ([DateTimeOffset]$dt).ToUnixTimeMilliseconds()
                } elseif ($durKey -eq "7d") {
                    $dt = [DateTime]::UtcNow.AddDays(7)
                    $newMutedUntil = $dt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                    $newMutedUntilMs = ([DateTimeOffset]$dt).ToUnixTimeMilliseconds()
                } elseif ($durKey -eq "30d") {
                    $dt = [DateTime]::UtcNow.AddDays(30)
                    $newMutedUntil = $dt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                    $newMutedUntilMs = ([DateTimeOffset]$dt).ToUnixTimeMilliseconds()
                }
                $target | Add-Member -NotePropertyName mutedUntil -NotePropertyValue $newMutedUntil -Force
                $target | Add-Member -NotePropertyName mutedUntilMs -NotePropertyValue $newMutedUntilMs -Force
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    username     = $target.username
                    mutedUntil   = $newMutedUntil
                    mutedUntilMs = $newMutedUntilMs
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/admin/user/ban" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                $callerAdm = [bool]($usr -and ($usr.PSObject.Properties.Name -contains "isAdmin") -and $usr.isAdmin)
                $callerHlp = [bool]($usr -and ($usr.PSObject.Properties.Name -contains "isHelper") -and $usr.isHelper)
                if (-not $usr -or (-not $callerAdm -and -not $callerHlp)) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin / Helper." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $targetName = ([string]$body.username).Trim()
                $durKey = if ($body.PSObject.Properties.Name -contains "duration" -and $body.duration) { ([string]$body.duration).Trim().ToLower() } else { "" }
                $wantBan = if ($durKey -eq "unban") { $false } elseif ($durKey -in @("3d", "7d", "30d", "permanent")) { $true } elseif ($body.PSObject.Properties.Name -contains "ban") { [bool]$body.ban } else { $true }
                if (-not $durKey) { $durKey = if ($wantBan) { "permanent" } else { "unban" } }
                $db = Load-Database
                $target = $db.users | Where-Object { $_.username.ToLower() -eq $targetName.ToLower() } | Select-Object -First 1
                if (-not $target) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akun tidak ditemukan." }) -StatusCode 404
                    continue
                }
                $targetIsAdm = ($target.PSObject.Properties.Name -contains "isAdmin") -and [bool]$target.isAdmin
                if ($target.username.ToLower() -eq "aliluther" -or $target.username.ToLower() -eq $usr.username.ToLower() -or $targetIsAdm) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Tidak dapat membanned akun Admin atau diri sendiri!" }) -StatusCode 403
                    continue
                }
                # Banned Akun saja (3 Hari / 7 Hari / 30 Hari / Selamanya / Unban): otomatis logout & hapus seluruh pesan user di Chat Public!
                $newBanUntil = ""
                $newBanUntilMs = [int64]0
                if ($wantBan) {
                    if ($durKey -eq "3d") {
                        $bdt = [DateTime]::UtcNow.AddDays(3)
                        $newBanUntil = $bdt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                        $newBanUntilMs = ([DateTimeOffset]$bdt).ToUnixTimeMilliseconds()
                    } elseif ($durKey -eq "7d") {
                        $bdt = [DateTime]::UtcNow.AddDays(7)
                        $newBanUntil = $bdt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                        $newBanUntilMs = ([DateTimeOffset]$bdt).ToUnixTimeMilliseconds()
                    } elseif ($durKey -eq "30d") {
                        $bdt = [DateTime]::UtcNow.AddDays(30)
                        $newBanUntil = $bdt.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                        $newBanUntilMs = ([DateTimeOffset]$bdt).ToUnixTimeMilliseconds()
                    }
                    $target | Add-Member -NotePropertyName isBanned -NotePropertyValue $true -Force
                    $target | Add-Member -NotePropertyName bannedUntil -NotePropertyValue $newBanUntil -Force
                    $target | Add-Member -NotePropertyName bannedUntilMs -NotePropertyValue $newBanUntilMs -Force
                    $db.sessions = To-ArrayList ($db.sessions | Where-Object { $_.username.ToLower() -ne $target.username.ToLower() })
                    $db.testimonials = To-ArrayList ($db.testimonials | Where-Object { $_.name.ToLower() -ne $target.username.ToLower() })
                } else {
                    $target | Add-Member -NotePropertyName isBanned -NotePropertyValue $false -Force
                    $target | Add-Member -NotePropertyName bannedUntil -NotePropertyValue "" -Force
                    $target | Add-Member -NotePropertyName bannedUntilMs -NotePropertyValue ([int64]0) -Force
                }
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok            = $true
                    username      = $target.username
                    isBanned      = $wantBan
                    duration      = $durKey
                    bannedUntil   = $newBanUntil
                    bannedUntilMs = $newBanUntilMs
                    testimonials  = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/admin/user/helper" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr -or -not ($usr.PSObject.Properties.Name -contains "isAdmin") -or -not $usr.isAdmin) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $targetName = ([string]$body.username).Trim()
                $grant = [bool]$body.grant
                $db = Load-Database
                $target = $db.users | Where-Object { $_.username.ToLower() -eq $targetName.ToLower() } | Select-Object -First 1
                if (-not $target) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akun tidak ditemukan." }) -StatusCode 404
                    continue
                }
                if ($target.username.ToLower() -eq "aliluther") {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Role akun Admin utama tidak bisa diubah." }) -StatusCode 400
                    continue
                }
                $target | Add-Member -NotePropertyName isHelper -NotePropertyValue $grant -Force
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    username     = $target.username
                    isHelper     = $grant
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/admin/user/password" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr -or -not $usr.isAdmin) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $targetName = ([string]$body.username).Trim()
                $newPass = [string]$body.newPassword
                if ($newPass.Length -lt 6) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Password baru minimal 6 karakter." }) -StatusCode 400
                    continue
                }
                $db = Load-Database
                $target = $db.users | Where-Object { $_.username.ToLower() -eq $targetName.ToLower() } | Select-Object -First 1
                if (-not $target) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akun tidak ditemukan." }) -StatusCode 404
                    continue
                }
                $newSalt = [Guid]::NewGuid().ToString("N").Substring(0, 12)
                $target.salt = $newSalt
                $target.passwordHash = Get-SaltedHash -Password $newPass -Salt $newSalt
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $true; username = $target.username })
            } elseif ($path -eq "/api/admin/user/delete" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr -or -not $usr.isAdmin) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $targetName = ([string]$body.username).Trim()
                if ($targetName.ToLower() -eq $usr.username.ToLower() -or $targetName.ToLower() -eq "aliluther") {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akun Admin utama tidak bisa dihapus!" }) -StatusCode 400
                    continue
                }
                $db = Load-Database
                $db.users = To-ArrayList ($db.users | Where-Object { $_.username.ToLower() -ne $targetName.ToLower() })
                $db.sessions = To-ArrayList ($db.sessions | Where-Object { $_.username.ToLower() -ne $targetName.ToLower() })
                $db.donors = To-ArrayList ($db.donors | Where-Object { $_.username.ToLower() -ne $targetName.ToLower() })
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/admin/testimonial/delete" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr -or -not $usr.isAdmin) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $delId = if ($body.id) { ([string]$body.id).Trim() } else { "" }
                $delIdx = if ($null -ne $body.index) { [int]$body.index } else { -1 }

                $db = Load-Database
                $before = $db.testimonials.Count
                if ($delId -and $delId.Length -gt 0) {
                    $db.testimonials = To-ArrayList ($db.testimonials | Where-Object { ([string]$_.id) -ne $delId })
                } elseif ($delIdx -ge 0 -and $delIdx -lt $db.testimonials.Count) {
                    $db.testimonials.RemoveAt($delIdx)
                }
                if ($db.testimonials.Count -eq $before) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Pesan tidak ditemukan." }) -StatusCode 404
                    continue
                }
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/admin/testimonial/pin" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr -or -not $usr.isAdmin) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $pinId = if ($body.id) { ([string]$body.id).Trim() } else { "" }
                $pinIdx = if ($null -ne $body.index) { [int]$body.index } else { -1 }

                $db = Load-Database
                $targetItem = $null
                if ($pinId -and $pinId.Length -gt 0) {
                    $targetItem = $db.testimonials | Where-Object { ([string]$_.id) -eq $pinId } | Select-Object -First 1
                } elseif ($pinIdx -ge 0 -and $pinIdx -lt $db.testimonials.Count) {
                    $targetItem = $db.testimonials[$pinIdx]
                }
                if (-not $targetItem) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Pesan tidak ditemukan." }) -StatusCode 404
                    continue
                }
                $currentlyPinned = ($targetItem.PSObject.Properties.Name -contains "isPinned") -and [bool]$targetItem.isPinned
                $wantPin = if ($body.PSObject.Properties.Name -contains "pin") { [bool]$body.pin } else { (-not $currentlyPinned) }
                foreach ($item in @($db.testimonials)) {
                    $item | Add-Member -NotePropertyName isPinned -NotePropertyValue $false -Force
                }
                if ($wantPin) {
                    $targetItem | Add-Member -NotePropertyName isPinned -NotePropertyValue $true -Force
                }
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    isPinned     = $wantPin
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/admin/discord-config" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr -or -not $usr.isAdmin) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akses ditolak! Khusus Admin." }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $cfg = Load-DonationConfig
                if ($body.PSObject.Properties.Name -contains "discordBotToken") {
                    $cfg | Add-Member -NotePropertyName discordBotToken -NotePropertyValue ([string]$body.discordBotToken).Trim() -Force
                }
                if ($body.PSObject.Properties.Name -contains "discordChannelId") {
                    $rawChan = ([string]$body.discordChannelId).Trim()
                    if ($rawChan -match 'discord\.com\/channels\/\d+\/(\d+)') { $rawChan = $Matches[1] }
                    $cfg | Add-Member -NotePropertyName discordChannelId -NotePropertyValue $rawChan -Force
                }
                if ($body.PSObject.Properties.Name -contains "takoApiKey") {
                    $cfg | Add-Member -NotePropertyName takoApiKey -NotePropertyValue ([string]$body.takoApiKey).Trim() -Force
                }
                [System.IO.File]::WriteAllText($ConfigFile, ($cfg | ConvertTo-Json -Depth 5), [System.Text.Encoding]::UTF8)
                $syncRes = Sync-DiscordChannelDonations
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok   = $true
                    sync = $syncRes
                })
            } elseif ($path -eq "/api/auth/logout" -and $req.Method -eq "POST") {
                $tok = Get-RequestToken $req
                if ($tok) {
                    $db = Load-Database
                    $db.sessions = @($db.sessions | Where-Object { $_.token -ne $tok })
                    Save-Database -Db $db
                }
                Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $true })
            } elseif ($path -eq "/api/testimonials" -and $req.Method -eq "GET") {
                # Auto-sync Discord donations in background at most once every 3 seconds
                Invoke-AutoSyncDonationsThrottled -CooldownSeconds 3
                $db = Load-Database
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/testimonials" -and $req.Method -eq "POST") {

                $usr = Get-SessionUser $req
                if (-not $usr) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Kamu harus Login terlebih dahulu untuk mengirim pesan!" }) -StatusCode 401
                    continue
                }
                $muteSt = Test-IsUserMuted -User $usr
                if ($muteSt.muted) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{
                        ok           = $false
                        muted        = $true
                        mutedUntil   = $muteSt.mutedUntil
                        mutedUntilMs = $muteSt.mutedUntilMs
                        error        = "Akun kamu sedang di-mute sampai $($muteSt.mutedUntil)!"
                    }) -StatusCode 403
                    continue
                }
                $body = $req.Body | ConvertFrom-Json
                $msg = ([string]$body.message).Trim()
                if (-not $msg) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Pesan tidak boleh kosong." }) -StatusCode 400
                    continue
                }
                if ($msg.Length -gt 260) { $msg = $msg.Substring(0, 260) }

                $db = Load-Database
                $isDonorNow = Test-IsDonor -Db $db -Username $usr.username
                $item = [PSCustomObject]@{
                    id        = ("t_" + [Guid]::NewGuid().ToString("N").Substring(0, 10))
                    name      = $usr.username
                    message   = $msg
                    isDonor   = $isDonorNow
                    createdAt = (Get-Date).ToUniversalTime().ToString("o")
                }
                [void]$db.testimonials.Add($item)
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    item         = $item
                    testimonials = @(Enrich-Testimonials -Db $db)
                })
            } elseif ($path -eq "/api/support/messages" -and $req.Method -eq "GET") {
                $usr = Get-SessionUser $req
                if (-not $usr) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Login diperlukan untuk Chat Admin." }) -StatusCode 401
                    continue
                }
                $db = Load-Database
                $callerAdm = [bool](($usr.PSObject.Properties.Name -contains "isAdmin") -and [bool]$usr.isAdmin)
                $callerHlp = [bool](($usr.PSObject.Properties.Name -contains "isHelper") -and [bool]$usr.isHelper)
                $isStaff = ($callerAdm -or $callerHlp)
                $meLow = ([string]$usr.username).Trim().ToLower()
                $allMsgs = To-ArrayList $db.supportMessages
                $q = [string]$req.Query
                $selUser = ""
                $peek = $false
                if ($q) {
                    foreach ($pair in ($q -split '&')) {
                        if ($pair -match '^user=(.+)$') {
                            try { $selUser = [System.Uri]::UnescapeDataString($Matches[1]) } catch { $selUser = $Matches[1] }
                        } elseif ($pair -eq "peek=1") {
                            $peek = $true
                        }
                    }
                }
                $threadsMap = @{}
                $unreadTotal = 0
                $staffUnread = 0
                $staffRoom = $null
                foreach ($m in $allMsgs) {
                    $mUser = ([string]$m.username).Trim()
                    if (-not $mUser) { continue }
                    $mLow = $mUser.ToLower()
                    $mRole = if ($m.PSObject.Properties.Name -contains "senderRole") { [string]$m.senderRole } else { "user" }
                    $mStaff = ($mRole -eq "admin" -or $mRole -eq "helper")
                    $mReadStaff = if ($m.PSObject.Properties.Name -contains "readByStaff") { [bool]$m.readByStaff } else { $mStaff }
                    $mReadUser = if ($m.PSObject.Properties.Name -contains "readByUser") { [bool]$m.readByUser } else { $mStaff }
                    if ($mUser -eq "__staff__") {
                        if ($isStaff) {
                            if (-not $staffRoom) { $staffRoom = [PSCustomObject]@{ lastMessage = ""; lastAt = ""; lastRole = "admin" } }
                            $staffRoom.lastMessage = [string]$m.message
                            $staffRoom.lastAt = [string]$m.createdAt
                            $staffRoom.lastRole = $mRole
                            if (-not $mReadStaff) { $staffUnread = $staffUnread + 1; $unreadTotal = $unreadTotal + 1 }
                        }
                        continue
                    }
                    if ($isStaff) {
                        if (-not $threadsMap.ContainsKey($mLow)) {
                            $uObj = $db.users | Where-Object { $_.username.ToLower() -eq $mLow } | Select-Object -First 1
                            $disp = if ($uObj -and ($uObj.PSObject.Properties.Name -contains "displayName") -and $uObj.displayName) { [string]$uObj.displayName } else { $mUser }
                            $av = if ($uObj -and ($uObj.PSObject.Properties.Name -contains "avatar") -and $uObj.avatar) { [string]$uObj.avatar } else { "" }
                            $threadsMap[$mLow] = [PSCustomObject]@{
                                username = $mUser
                                displayName = $disp
                                avatar = $av
                                lastMessage = ""
                                lastAt = ""
                                lastRole = "user"
                                unread = 0
                            }
                        }
                        $th = $threadsMap[$mLow]
                        if ((-not $mStaff) -and (-not $mReadStaff)) { $th.unread = [int]$th.unread + 1; $unreadTotal = $unreadTotal + 1 }
                        $th.lastMessage = [string]$m.message
                        $th.lastAt = [string]$m.createdAt
                        $th.lastRole = $mRole
                    } else {
                        if ($mLow -eq $meLow -and $mStaff -and (-not $mReadUser)) { $unreadTotal = $unreadTotal + 1 }
                    }
                }
                $outMsgs = New-Object System.Collections.ArrayList
                $readChanged = $false
                foreach ($m in $allMsgs) {
                    $mUser = ([string]$m.username).Trim()
                    if (-not $mUser) { continue }
                    $mLow = $mUser.ToLower()
                    $mRole = if ($m.PSObject.Properties.Name -contains "senderRole") { [string]$m.senderRole } else { "user" }
                    $mStaff = ($mRole -eq "admin" -or $mRole -eq "helper")
                    if ($isStaff) {
                        if ($selUser -eq "__staff__") { $include = ($mUser -eq "__staff__") }
                        else { $include = (($selUser -ne "") -and ($mLow -eq $selUser.ToLower()) -and ($mUser -ne "__staff__")) }
                    } else {
                        $include = (($mLow -eq $meLow) -and ($mUser -ne "__staff__"))
                    }
                    if (-not $include) { continue }
                    $mReadStaff = if ($m.PSObject.Properties.Name -contains "readByStaff") { [bool]$m.readByStaff } else { $mStaff }
                    $mReadUser = if ($m.PSObject.Properties.Name -contains "readByUser") { [bool]$m.readByUser } else { $mStaff }
                    $senderDisp = if ($m.PSObject.Properties.Name -contains "senderName" -and $m.senderName) { [string]$m.senderName } else { if ($mStaff) { "Admin / Helper" } else { $mUser } }
                    [void]$outMsgs.Add([PSCustomObject]@{
                        id = [string]$m.id
                        username = [string]$m.username
                        senderRole = $mRole
                        isStaff = $mStaff
                        senderName = $senderDisp
                        senderUsername = if ($m.PSObject.Properties.Name -contains "senderUsername") { [string]$m.senderUsername } else { "" }
                        message = [string]$m.message
                        createdAt = [string]$m.createdAt
                    })
                    if (-not $peek) {
                        if ($isStaff -and (-not $mStaff) -and (-not $mReadStaff)) {
                            $m | Add-Member -NotePropertyName readByStaff -NotePropertyValue $true -Force
                            $readChanged = $true
                        }
                        if ((-not $isStaff) -and $mStaff -and (-not $mReadUser)) {
                            $m | Add-Member -NotePropertyName readByUser -NotePropertyValue $true -Force
                            $readChanged = $true
                        }
                    }
                }
                if ($readChanged) { Save-Database -Db $db }
                if ($outMsgs.Count -gt 400) {
                    $outMsgs = To-ArrayList ($outMsgs | Select-Object -Last 400)
                }
                $threadsArr = @()
                if ($isStaff) { $threadsArr = @($threadsMap.Values | Sort-Object -Property lastAt -Descending) }
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok = $true
                    isStaff = $isStaff
                    username = [string]$usr.username
                    selectedUser = $selUser
                    threads = @($threadsArr)
                    staffRoom = $staffRoom
                    messages = @($outMsgs)
                    unreadTotal = $unreadTotal
                })
            } elseif ($path -eq "/api/support/messages" -and $req.Method -eq "POST") {
                $usr = Get-SessionUser $req
                if (-not $usr) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Login diperlukan untuk Chat Admin." }) -StatusCode 401
                    continue
                }
                $db = Load-Database
                $callerAdm = [bool](($usr.PSObject.Properties.Name -contains "isAdmin") -and [bool]$usr.isAdmin)
                $callerHlp = [bool](($usr.PSObject.Properties.Name -contains "isHelper") -and [bool]$usr.isHelper)
                $isStaff = ($callerAdm -or $callerHlp)
                $body = $null
                try { $body = $req.Body | ConvertFrom-Json } catch { $body = $null }
                if (-not $body) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Data pesan tidak valid." }) -StatusCode 400
                    continue
                }
                $text = ([string]$body.message).Trim()
                if (-not $text) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Pesan tidak boleh kosong." }) -StatusCode 400
                    continue
                }
                if ($text.Length -gt 1000) { $text = $text.Substring(0, 1000) }
                $senderRole = if ($callerAdm) { "admin" } elseif ($callerHlp) { "helper" } else { "user" }
                $targetUser = ([string]$body.toUser).Trim()
                if ($isStaff) {
                    if (-not $targetUser) {
                        Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Pilih user yang mau dibalas dulu." }) -StatusCode 400
                        continue
                    }
                    if ($targetUser -eq "__staff__") {
                        $threadUser = "__staff__"
                        $threadUserId = ""
                    } else {
                        $target = $db.users | Where-Object { $_.username.ToLower() -eq $targetUser.ToLower() } | Select-Object -First 1
                        if (-not $target) {
                            Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Akun user tidak ditemukan." }) -StatusCode 404
                            continue
                        }
                        $threadUser = [string]$target.username
                        $threadUserId = if ($target.PSObject.Properties.Name -contains "id") { [string]$target.id } else { "" }
                    }
                } else {
                    $muteSt = Test-IsUserMuted -User $usr
                    if ($muteSt.muted) {
                        Send-Json -Stream $stream -Object ([PSCustomObject]@{
                            ok = $false
                            muted = $true
                            mutedUntil = $muteSt.mutedUntil
                            mutedUntilMs = $muteSt.mutedUntilMs
                            error = "Akun kamu sedang di-mute sampai $($muteSt.mutedUntil)!"
                        }) -StatusCode 403
                        continue
                    }
                    $threadUser = [string]$usr.username
                    $threadUserId = if ($usr.PSObject.Properties.Name -contains "id") { [string]$usr.id } else { "" }
                }
                $senderDisp = if ($usr.PSObject.Properties.Name -contains "displayName" -and $usr.displayName) { [string]$usr.displayName } else { [string]$usr.username }
                $item = [PSCustomObject]@{
                    id = ("sm_" + [Guid]::NewGuid().ToString("N").Substring(0, 12))
                    username = $threadUser
                    userId = $threadUserId
                    senderRole = $senderRole
                    senderName = $senderDisp
                    senderUsername = [string]$usr.username
                    message = $text
                    createdAt = (Get-Date).ToUniversalTime().ToString("o")
                    readByStaff = $isStaff
                    readByUser = (-not $isStaff)
                }
                [void]$db.supportMessages.Add($item)
                Save-Database -Db $db
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok = $true
                    item = $item
                    isStaff = $isStaff
                })
            } elseif (($path -eq "/api/tako-webhook" -or $path -eq "/api/discord-proxy") -and $req.Method -eq "POST") {
                $res = Process-DonationPayload -RawBody $req.Body -AllowForwardToDiscord $true
                Send-Json -Stream $stream -Object $res
            } elseif ($path -eq "/api/donations/sync-discord") {
                $syncRes = Sync-DiscordChannelDonations
                Send-Json -Stream $stream -Object $syncRes
            } elseif ($path -eq "/api/donations/status") {
                $db = Load-Database
                $cfg = Load-DonationConfig
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok             = $true
                    minDonorAmount = $cfg.minDonorAmount
                    donorCount     = @($db.donors).Count
                    donors         = @($db.donors | Select-Object username, totalDonated, updatedAt)
                    hasDiscordBot  = [bool]($cfg.discordBotToken -and $cfg.discordChannelId)
                })
            } elseif ($path -eq "/api/status") {
                $ytdlp = Find-Tool "yt-dlp"
                $ffmpeg = Find-Tool "ffmpeg"
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok           = $true
                    server       = "AutoClip Local Engine"
                    port         = $Port
                    hasYtDlp     = [bool]$ytdlp
                    hasFfmpeg    = [bool]$ffmpeg
                    canExportMp4 = ([bool]$ytdlp -and [bool]$ffmpeg)
                    hasAuthDb    = $true
                    clipsDir     = $ClipsDir
                })
            } elseif ($path -eq "/api/analyze") {
                $qs = [System.Web.HttpUtility]::ParseQueryString($req.Query)
                $url = $qs["url"]
                $dur = 30
                if ($qs["duration"] -and ($qs["duration"] -match '^\d+$')) { $dur = [int]$qs["duration"] }
                $maxClips = 6
                if ($qs["maxClips"] -and ($qs["maxClips"] -match '^\d+$')) { $maxClips = [int]$qs["maxClips"] }
                $sens = if ($qs["sensitivity"]) { $qs["sensitivity"] } else { "medium" }

                $analysis = Analyze-YouTubeVideo -VideoUrl $url -TargetDuration $dur -MaxClips $maxClips -Sensitivity $sens
                Send-Json -Stream $stream -Object $analysis
            } elseif ($path -eq "/api/scan-frames") {
                $qs = [System.Web.HttpUtility]::ParseQueryString($req.Query)
                $vid = $qs["videoId"]
                $timesList = New-Object System.Collections.ArrayList
                if ($qs["times"]) {
                    foreach ($part in ($qs["times"] -split ",")) {
                        if ($part -match '^\d+(\.\d+)?$') {
                            [void]$timesList.Add([double]$part)
                        }
                    }
                }
                if ($timesList.Count -eq 0) { $timesList = @(15.0, 60.0, 120.0) }
                $scanRes = Capture-YouTubeScanFrames -VideoId $vid -Times @($timesList)
                Send-Json -Stream $stream -Object $scanRes
            } elseif ($path -eq "/api/frame") {
                $qs = [System.Web.HttpUtility]::ParseQueryString($req.Query)
                $vid = $qs["videoId"]
                $tSec = 10.0
                if ($qs["time"] -and ($qs["time"] -match '^\d+(\.\d+)?$')) { $tSec = [double]$qs["time"] }
                $frameResult = Capture-YouTubeFrame -VideoId $vid -TimeSec $tSec
                Send-Json -Stream $stream -Object $frameResult
            } elseif ($path -match '^/clips/([a-zA-Z0-9._-]+\.mp4)$') {
                $clipFileName = $Matches[1]
                $clipFullPath = Join-Path $ClipsDir $clipFileName
                $qs = [System.Web.HttpUtility]::ParseQueryString($req.Query)
                $dlName = if ($qs["download"] -eq "1") { $clipFileName } else { $null }
                $rangeHdr = if ($req.Headers.ContainsKey("range")) { $req.Headers["range"] } else { $null }
                Send-VideoRange -Stream $stream -FilePath $clipFullPath -RangeHeader $rangeHdr -DownloadName $dlName
            } elseif ($path -eq "/api/segment-frames" -and $req.Method -eq "POST") {
                $body = $req.Body | ConvertFrom-Json
                $segMode = if ($body.mode) { [string]$body.mode } else { "gameplay" }
                $segRes = Extract-ClipScanFrames -VideoId $body.videoId -StartSec ([double]$body.start) -EndSec ([double]$body.end) -Mode $segMode
                Send-Json -Stream $stream -Object $segRes
            } elseif ($path -eq "/api/prepare-clip" -and $req.Method -eq "POST") {
                $body = $req.Body | ConvertFrom-Json
                $splitOrder = if ($body.splitOrder) { [string]$body.splitOrder } else { "cam-top" }
                $camRatio = if ($null -ne $body.camRatio) { [double]$body.camRatio } else { 0.38 }
                $tSegs = if ($body.PSObject.Properties.Name -contains "timelineSegments") { $body.timelineSegments } else { $null }
                $pSegParam = if ($body.PSObject.Properties.Name -contains "partnerSegment") { $body.partnerSegment } else { $null }
                $clipTok = Get-RequestToken $req
                $isDonorBoost = $false
                if ($clipTok) {
                    $dbBoost = Load-Database
                    $sessBoost = $dbBoost.sessions | Where-Object { $_.token -eq $clipTok } | Select-Object -First 1
                    if ($sessBoost) {
                        $usrBoost = $dbBoost.users | Where-Object { $_.username -eq $sessBoost.username } | Select-Object -First 1
                        if ($usrBoost -and $usrBoost.isDonor) { $isDonorBoost = $true }
                    }
                }
                $prep = Prepare-YouTubeClip -VideoId $body.videoId -StartSec ([double]$body.start) -EndSec ([double]$body.end) -Aspect ([string]$body.aspect) -Facecam $body.facecam -SplitOrder $splitOrder -CamRatio $camRatio -TimelineSegments $tSegs -PartnerSegment $pSegParam -DonorBoost $isDonorBoost
                Send-Json -Stream $stream -Object ([PSCustomObject]@{
                    ok         = $true
                    rawUrl     = $prep.rawUrl
                    mp4Url     = $prep.mp4Url
                    fileName   = $prep.fileName
                    sizeBytes  = $prep.sizeBytes
                    donorBoost = $isDonorBoost
                })
            } elseif ($path -eq "/api/clip" -and $req.Method -eq "POST") {
                $body = $req.Body | ConvertFrom-Json
                $splitOrder = if ($body.splitOrder) { [string]$body.splitOrder } else { "cam-top" }
                $camRatio = if ($null -ne $body.camRatio) { [double]$body.camRatio } else { 0.38 }
                $tSegs = if ($body.PSObject.Properties.Name -contains "timelineSegments") { $body.timelineSegments } else { $null }
                $pSegParam = if ($body.PSObject.Properties.Name -contains "partnerSegment") { $body.partnerSegment } else { $null }
                $clipTok = Get-RequestToken $req
                $isDonorBoost = $false
                if ($clipTok) {
                    $dbBoost = Load-Database
                    $sessBoost = $dbBoost.sessions | Where-Object { $_.token -eq $clipTok } | Select-Object -First 1
                    if ($sessBoost) {
                        $usrBoost = $dbBoost.users | Where-Object { $_.username -eq $sessBoost.username } | Select-Object -First 1
                        if ($usrBoost -and $usrBoost.isDonor) { $isDonorBoost = $true }
                    }
                }
                $prep = Prepare-YouTubeClip -VideoId $body.videoId -StartSec ([double]$body.start) -EndSec ([double]$body.end) -Aspect ([string]$body.aspect) -Facecam $body.facecam -SplitOrder $splitOrder -CamRatio $camRatio -TimelineSegments $tSegs -PartnerSegment $pSegParam -DonorBoost $isDonorBoost
                Send-VideoRange -Stream $stream -FilePath $prep.outFile -DownloadName $prep.fileName
            } else {
                # Serve static files from public/ (e.g. overlay-generator.html, count.html, credits-generator.html, config.js, css/*, js/*)
                $rel = [System.Uri]::UnescapeDataString($path.TrimStart('/'))
                $served = $false
                if ($rel -and ($rel -notmatch '\.\.') -and ($rel -notmatch '[\\:*?"<>|]')) {
                    $relWin = $rel -replace '/', '\'
                    $cand = [System.IO.Path]::GetFullPath((Join-Path $MainSiteDir $relWin))
                    $pubFull = [System.IO.Path]::GetFullPath($MainSiteDir)
                    if ($cand.StartsWith($pubFull, [System.StringComparison]::OrdinalIgnoreCase) -and (Test-Path $cand -PathType Leaf)) {
                        $ext = [System.IO.Path]::GetExtension($cand).ToLower()
                        $mime = switch ($ext) {
                            ".html" { "text/html; charset=utf-8" }
                            ".htm"  { "text/html; charset=utf-8" }
                            ".css"  { "text/css; charset=utf-8" }
                            ".js"   { "application/javascript; charset=utf-8" }
                            ".json" { "application/json; charset=utf-8" }
                            ".png"  { "image/png" }
                            ".jpg"  { "image/jpeg" }
                            ".jpeg" { "image/jpeg" }
                            ".webp" { "image/webp" }
                            ".svg"  { "image/svg+xml" }
                            ".ico"  { "image/x-icon" }
                            default { "application/octet-stream" }
                        }
                        Send-File -Stream $stream -FilePath $cand -ContentType $mime
                        $served = $true
                    }
                }
                if (-not $served) {
                    Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = "Endpoint tidak ditemukan." }) -StatusCode 404
                }
            }
        } catch {
            try {
                $errMsg = $_.Exception.Message
                Send-Json -Stream $stream -Object ([PSCustomObject]@{ ok = $false; error = $errMsg }) -StatusCode 500
            } catch {}
        } finally {
            $client.Close()
        }
    }
} finally {
    $listener.Stop()
}
