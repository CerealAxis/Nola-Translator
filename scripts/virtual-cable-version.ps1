$ErrorActionPreference = 'SilentlyContinue'
$device = Get-PnpDevice -Class MEDIA | Where-Object { $_.FriendlyName -eq 'VB-Audio Virtual Cable' -and $_.Status -eq 'OK' } | Select-Object -First 1
if ($device) { (Get-PnpDeviceProperty -InstanceId $device.InstanceId -KeyName 'DEVPKEY_Device_DriverVersion').Data }
