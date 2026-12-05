param(
    [string]$ServerUrl = "http://localhost:3000",
    [switch]$DryRunShutdown
)

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

$script:AllowClose = $false
$script:Warned30 = $false
$script:Warned10 = $false
$script:Warned5  = $false
$script:ShutdownTriggered = $false
$script:LastQrLoaded = $false

function Format-TimeSpanSec([int]$sec) {
    if ($sec -lt 0) { $sec = 0 }
    $ts = [TimeSpan]::FromSeconds($sec)
    return "{0:00}:{1:00}:{2:00}" -f [int]$ts.TotalHours, $ts.Minutes, $ts.Seconds
}

# --- 1. FLOATING MINI HUD ---
[xml]$hudXaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" Width="220" Height="76"
        WindowStartupLocation="Manual">
    <Border Name="HudBorder" Background="#E60F172A" BorderBrush="#38BDF8" BorderThickness="1.5" CornerRadius="12" Padding="10,6">
        <StackPanel>
            <Grid>
                <TextBlock Name="HudLabel" Text="PC TIME LEFT" Foreground="#94A3B8" FontSize="10" FontWeight="Bold" VerticalAlignment="Center"/>
                <Button Name="PauseBtn" Content="Pause &amp; Lock" HorizontalAlignment="Right"
                        Background="#F59E0B" Foreground="#0F172A" FontSize="10" FontWeight="Bold"
                        Padding="6,2" BorderThickness="0" Cursor="Hand"/>
            </Grid>
            <TextBlock Name="HudTimer" Text="00:00:00" Foreground="#F8FAFC" FontSize="24" FontWeight="ExtraBold"
                       HorizontalAlignment="Center" Margin="0,3,0,0"/>
        </StackPanel>
    </Border>
</Window>
"@

$hudReader = New-Object System.Xml.XmlNodeReader $hudXaml
$hudWin = [Windows.Markup.XamlReader]::Load($hudReader)
$hudBorder = $hudWin.FindName("HudBorder")
$hudLabel  = $hudWin.FindName("HudLabel")
$hudTimer  = $hudWin.FindName("HudTimer")
$pauseBtn  = $hudWin.FindName("PauseBtn")

$screenW = [System.Windows.SystemParameters]::PrimaryScreenWidth
$hudWin.Left = $screenW - $hudWin.Width - 16
$hudWin.Top  = 16

$hudWin.Add_MouseLeftButtonDown({ $hudWin.DragMove() })
$hudWin.Add_Closing({ param($s, $e) if (-not $script:AllowClose) { $e.Cancel = $true } })

$pauseBtn.Add_Click({
    try {
        Invoke-RestMethod -Uri "$ServerUrl/api/session/pause" -Method Post -TimeoutSec 3 | Out-Null
    } catch {}
})

# --- 2. FULLSCREEN LOCK SCREEN ---
[xml]$lockXaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        WindowStyle="None" WindowState="Maximized" ResizeMode="NoResize"
        Topmost="True" ShowInTaskbar="False" Background="#0F172A">
    <Grid>
        <Border Background="#1E293B" CornerRadius="20" Padding="32" Width="500"
                HorizontalAlignment="Center" VerticalAlignment="Center">
            <StackPanel HorizontalAlignment="Center">
                <TextBlock Name="LockTitle" Text="PC LOCKED" Foreground="#EF4444"
                           FontSize="28" FontWeight="ExtraBold" HorizontalAlignment="Center"/>
                <TextBlock Name="LockBalance" Text="Total Time Left: 00:00:00" Foreground="#F8FAFC"
                           FontSize="20" FontWeight="SemiBold" HorizontalAlignment="Center" Margin="0,8,0,2"/>
                <TextBlock Name="LockBreakdown" Text="Today's Free: 00:30:00  |  Paid: 00:00:00" Foreground="#94A3B8"
                           FontSize="13" HorizontalAlignment="Center" Margin="0,0,0,6"/>
                <TextBlock Name="RateText" Text="Free 30 mins/day (expires daily) • PHP 14/hr after" Foreground="#38BDF8"
                           FontSize="12" FontWeight="SemiBold" HorizontalAlignment="Center" Margin="0,0,0,8"/>

                <TextBlock Name="ShutdownBanner" Text="" Foreground="#FCA5A5" Background="#33EF4444"
                           Padding="10,6" FontSize="14" FontWeight="Bold" HorizontalAlignment="Center"
                           Margin="0,4,0,10" Visibility="Collapsed"/>

                <Border Name="QrBorder" Background="White" CornerRadius="12" Padding="10"
                        HorizontalAlignment="Center" Margin="0,4,0,8" Visibility="Collapsed">
                    <Image Name="QrImage" Width="180" Height="180" Stretch="Uniform"/>
                </Border>
                <TextBlock Name="PayNoteText" Text="Scan QR to pay, or enter a voucher code below."
                           Foreground="#94A3B8" FontSize="12" TextWrapping="Wrap"
                           TextAlignment="Center" Margin="0,0,0,12"/>

                <Button Name="ResumeBtn" Content="Start / Resume (Brother's Account)" Height="42"
                        Background="#22C55E" Foreground="#0F172A" FontWeight="Bold" FontSize="14"
                        BorderThickness="0" Cursor="Hand" Margin="0,0,0,12" Visibility="Collapsed"/>

                <Grid Margin="0,0,0,6">
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="*"/>
                        <ColumnDefinition Width="Auto"/>
                    </Grid.ColumnDefinitions>
                    <TextBox Name="VoucherBox" Grid.Column="0" Height="38" FontSize="14"
                             Padding="10,7" Background="#0F172A" Foreground="#F8FAFC"
                             BorderBrush="#334155" CharacterCasing="Upper" VerticalContentAlignment="Center"/>
                    <Button Name="RedeemBtn" Grid.Column="1" Content="Redeem" Width="96" Height="38"
                            Margin="8,0,0,0" Background="#38BDF8" Foreground="#0F172A"
                            FontWeight="Bold" BorderThickness="0" Cursor="Hand"/>
                </Grid>
                <TextBlock Name="LockMsg" Text="" Foreground="#22C55E" FontSize="13"
                           HorizontalAlignment="Center" Margin="0,0,0,12"/>

                <Border BorderBrush="#334155" BorderThickness="0,1,0,0" Padding="0,12,0,0">
                    <StackPanel Orientation="Horizontal" HorizontalAlignment="Center">
                        <PasswordBox Name="AdminPinBox" Width="110" Height="32" Background="#0F172A"
                                     Foreground="#F8FAFC" BorderBrush="#334155" VerticalContentAlignment="Center"/>
                        <Button Name="OwnerLoginBtn" Content="Owner Login (Free)" Height="32" Padding="12,0"
                                Margin="8,0,0,0" Background="#A855F7" Foreground="#FFFFFF"
                                FontWeight="Bold" FontSize="12" BorderThickness="0" Cursor="Hand"/>
                        <Button Name="AdminExitBtn" Content="Exit App" Height="32" Padding="10,0"
                                Margin="6,0,0,0" Background="#334155" Foreground="#CBD5E1"
                                FontSize="12" BorderThickness="0" Cursor="Hand"/>
                    </StackPanel>
                </Border>
            </StackPanel>
        </Border>
    </Grid>
</Window>
"@

$lockReader = New-Object System.Xml.XmlNodeReader $lockXaml
$lockWin = [Windows.Markup.XamlReader]::Load($lockReader)
$lockBalance    = $lockWin.FindName("LockBalance")
$lockBreakdown  = $lockWin.FindName("LockBreakdown")
$rateText       = $lockWin.FindName("RateText")
$shutdownBanner = $lockWin.FindName("ShutdownBanner")
$qrBorder       = $lockWin.FindName("QrBorder")
$qrImage        = $lockWin.FindName("QrImage")
$payNoteText    = $lockWin.FindName("PayNoteText")
$voucherBox     = $lockWin.FindName("VoucherBox")
$redeemBtn      = $lockWin.FindName("RedeemBtn")
$lockMsg        = $lockWin.FindName("LockMsg")
$resumeBtn      = $lockWin.FindName("ResumeBtn")
$adminPinBox    = $lockWin.FindName("AdminPinBox")
$ownerLoginBtn  = $lockWin.FindName("OwnerLoginBtn")
$adminExitBtn   = $lockWin.FindName("AdminExitBtn")

$lockWin.Add_Closing({ param($s, $e) if (-not $script:AllowClose) { $e.Cancel = $true } })

$redeemBtn.Add_Click({
    $code = $voucherBox.Text.Trim()
    if (-not $code) { return }
    try {
        $body = @{ code = $code } | ConvertTo-Json
        $res = Invoke-RestMethod -Uri "$ServerUrl/api/redeem" -Method Post -ContentType "application/json" -Body $body -TimeoutSec 5
        $lockMsg.Foreground = "#22C55E"
        $lockMsg.Text = "Added +$($res.minutes) minutes!"
        $voucherBox.Text = ""
    } catch {
        $lockMsg.Foreground = "#EF4444"
        $lockMsg.Text = "Invalid or already used voucher code."
    }
})

$resumeBtn.Add_Click({
    try {
        Invoke-RestMethod -Uri "$ServerUrl/api/session/resume" -Method Post -TimeoutSec 5 | Out-Null
    } catch {
        $lockMsg.Foreground = "#EF4444"
        $lockMsg.Text = "Could not start session."
    }
})

$ownerLoginBtn.Add_Click({
    $pin = $adminPinBox.Password
    if (-not $pin) { return }
    try {
        $body = @{ pin = $pin } | ConvertTo-Json
        $res = Invoke-RestMethod -Uri "$ServerUrl/api/owner/login" -Method Post -ContentType "application/json" -Body $body -TimeoutSec 5
        if ($res.ok) {
            $adminPinBox.Password = ""
            $lockMsg.Text = ""
        }
    } catch {
        $lockMsg.Foreground = "#EF4444"
        $lockMsg.Text = "Incorrect Admin PIN."
        $adminPinBox.Password = ""
    }
})

$adminExitBtn.Add_Click({
    $pin = $adminPinBox.Password
    if (-not $pin) { return }
    try {
        $body = @{ pin = $pin } | ConvertTo-Json
        $res = Invoke-RestMethod -Uri "$ServerUrl/api/admin/login" -Method Post -ContentType "application/json" -Body $body -TimeoutSec 5
        if ($res.ok) {
            $script:AllowClose = $true
            $lockWin.Close()
            $hudWin.Close()
            [System.Windows.Application]::Current.Shutdown()
        }
    } catch {
        $lockMsg.Foreground = "#EF4444"
        $lockMsg.Text = "Incorrect Admin PIN."
        $adminPinBox.Password = ""
    }
})

# --- 3. NON-BLOCKING WARNING POPUP ---
function Show-WarningPopup([string]$title, [string]$message) {
    [xml]$warnXaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" Width="360" Height="150"
        WindowStartupLocation="CenterScreen">
    <Border Background="#1E293B" BorderBrush="#F59E0B" BorderThickness="2" CornerRadius="14" Padding="20">
        <StackPanel VerticalAlignment="Center">
            <TextBlock Name="WTitle" Text="$title" Foreground="#F59E0B" FontSize="18" FontWeight="Bold" HorizontalAlignment="Center"/>
            <TextBlock Name="WMsg" Text="$message" Foreground="#F8FAFC" FontSize="14" TextWrapping="Wrap" TextAlignment="Center" Margin="0,8,0,14"/>
            <Button Name="WOk" Content="OK" Width="90" Height="32" Background="#F59E0B" Foreground="#0F172A" FontWeight="Bold" BorderThickness="0" Cursor="Hand"/>
        </StackPanel>
    </Border>
</Window>
"@
    $wReader = New-Object System.Xml.XmlNodeReader $warnXaml
    $wWin = [Windows.Markup.XamlReader]::Load($wReader)
    $wOk = $wWin.FindName("WOk")
    $wOk.Add_Click({ $wWin.Close() })
    $wWin.Show()
}

function Load-QrImage {
    try {
        $wc = New-Object System.Net.WebClient
        $bytes = $wc.DownloadData("$ServerUrl/api/qr")
        $ms = New-Object System.IO.MemoryStream(,$bytes)
        $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
        $bmp.BeginInit()
        $bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
        $bmp.StreamSource = $ms
        $bmp.EndInit()
        $bmp.Freeze()
        $qrImage.Source = $bmp
        $qrBorder.Visibility = "Visible"
        $script:LastQrLoaded = $true
    } catch {
        $qrBorder.Visibility = "Collapsed"
    }
}

# --- 4. POLLING TIMER (1s) ---
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(1)
$timer.Add_Tick({
    try {
        $st = Invoke-RestMethod -Uri "$ServerUrl/api/status" -Method Get -TimeoutSec 2
    } catch {
        return
    }

    $totalSec = [int]$st.totalAvailableSeconds
    $freeSec  = [int]$st.dailyFreeSeconds
    $paidSec  = [int]$st.balanceSeconds

    $fmtTotal = Format-TimeSpanSec $totalSec
    $fmtFree  = Format-TimeSpanSec $freeSec
    $fmtPaid  = Format-TimeSpanSec $paidSec

    $lockBalance.Text = "Total Time Left: $fmtTotal"
    $lockBreakdown.Text = "Today's Free: $fmtFree  |  Paid: $fmtPaid"
    $rateText.Text = "Free $($st.settings.dailyFreeMinutes) mins/day (expires daily) • $($st.settings.currency) $($st.settings.ratePerHour)/hr after"
    if ($st.settings.paymentNote) { $payNoteText.Text = $st.settings.paymentNote }

    if ($st.hasQr -and -not $script:LastQrLoaded) {
        Load-QrImage
    } elseif (-not $st.hasQr) {
        $qrBorder.Visibility = "Collapsed"
        $script:LastQrLoaded = $false
    }

    if ($st.status -eq "owner") {
        $script:ShutdownTriggered = $false
        if ($lockWin.IsVisible) { $lockWin.Hide() }
        if (-not $hudWin.IsVisible) { $hudWin.Show() }
        $hudLabel.Text = "OWNER MODE"
        $hudTimer.Text = "FREE USE"
        $pauseBtn.Content = "Lock PC"
    } elseif ($st.status -eq "active") {
        $script:ShutdownTriggered = $false
        if ($lockWin.IsVisible) { $lockWin.Hide() }
        if (-not $hudWin.IsVisible) { $hudWin.Show() }
        $hudLabel.Text = "BROTHER TIME LEFT"
        $hudTimer.Text = $fmtTotal
        $pauseBtn.Content = "Pause & Lock"

        # Reset warning flags if balance was topped up above threshold
        if ($totalSec -gt 1800) { $script:Warned30 = $false }
        if ($totalSec -gt 600)  { $script:Warned10 = $false }
        if ($totalSec -gt 300)  { $script:Warned5  = $false }

        # Trigger 30m, 10m, 5m warnings
        if ($totalSec -le 1800 -and $totalSec -gt 600 -and -not $script:Warned30) {
            $script:Warned30 = $true
            Show-WarningPopup "30 Minutes Remaining" "You have 30 minutes left on your account."
        } elseif ($totalSec -le 600 -and $totalSec -gt 300 -and -not $script:Warned10) {
            $script:Warned10 = $true
            Show-WarningPopup "10 Minutes Remaining" "You have 10 minutes left. Please save your work or load time."
        } elseif ($totalSec -le 300 -and $totalSec -gt 0 -and -not $script:Warned5) {
            $script:Warned5 = $true
            Show-WarningPopup "5 Minutes Remaining!" "Only 5 minutes left before the PC locks!"
        }
    } else {
        if ($hudWin.IsVisible) { $hudWin.Hide() }
        if (-not $lockWin.IsVisible) {
            $lockWin.Show()
            $lockWin.Activate()
        }

        if ($totalSec -gt 0) {
            $resumeBtn.Visibility = "Visible"
            $shutdownBanner.Visibility = "Collapsed"
        } else {
            $resumeBtn.Visibility = "Collapsed"
            if ($null -ne $st.shutdownRemainingSeconds) {
                $sdSec = [int]$st.shutdownRemainingSeconds
                $shutdownBanner.Visibility = "Visible"
                $shutdownBanner.Text = "No time left — PC will shut down in $(Format-TimeSpanSec $sdSec)"

                if ($sdSec -le 0 -and -not $script:ShutdownTriggered) {
                    $script:ShutdownTriggered = $true
                    if ($DryRunShutdown) {
                        $shutdownBanner.Text = "[DRY RUN] Shutdown would trigger now."
                    } else {
                        Start-Process "shutdown.exe" -ArgumentList "/s /t 0 /f" -NoNewWindow
                    }
                }
            }
        }
    }
})

$app = New-Object System.Windows.Application
$timer.Start()
$app.Run() | Out-Null
