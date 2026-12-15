$ErrorActionPreference = "Stop"
$dir = Join-Path $PSScriptRoot "public\img\photos"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$list = @(
  @("dayPath", "https://lh3.googleusercontent.com/grass-cs/AABkmLcXfheLADyUGSiPw7NSvh_GH8ZogJ3WwIQBouJ8xJSK2E-I-5RUoh5qjk_ZwQ__4sHdBjmTutQQVERheDbhIv0D7RVLwHwhfe_83-MH6aksrTSHhafUolXHgc9aGY4jYOQqmRs=w2400"),
  @("dayLawn", "https://lh3.googleusercontent.com/gps-cs-s/ANWiy9R5G4ZbbmHQ_Vd1WMC5wQpSEzvSvGzJktheLx1cihDygIT0zqz72Gw3PjowcSC2tRGGGQO-wGM--b8HxnbfAfwtPfwFl4LgQSDspRHcxI7uZinrf6EuftBW2FECLhrd_-ly78RSNA=w2400"),
  @("nightGarden", "https://lh3.googleusercontent.com/grass-cs/AABkmLdu9wxLmeeyJ5lydtU5cQAkpdV_IZvLrC8__w0ejRvhGfDMSZJFiPuHgKgwvgZE_7nEmwPAJSUjnQal4uxTQQio5uMz9nMVjOfHymp-3Yt9_uk8slBt_PGyOSBS8_eWXDf-Sc7hFw=w2400"),
  @("nightCottage", "https://lh3.googleusercontent.com/grass-cs/AABkmLen668daNq1PXEZx9nxVaiMj-2_3vL20vxFAr0qXbQVxO9IGgnX1TPog7WACkl1CpBituwTOqAOMlxHrhjBsP9KmemwfRe0dbyw_Pw5hHc5CRhigqFtY8bYGazkvsjr0XIiwkY=w2400"),
  @("nightPath", "https://lh3.googleusercontent.com/grass-cs/AABkmLd9I7YbS4rCtSd7_ifcj45n5VuQ52jrUTBcf3nxUK_TPa3LtHLUwGbLouPXhajYoh-HIN2ogi13_IqZf77Od0UBwx_WVoYGlzprtRjeuHagJFVgeHeWawGmakA6VIhfSrEdN8al=w2400"),
  @("lightTree", "https://lh3.googleusercontent.com/grass-cs/AABkmLfAUcC2re1qDhA8NBv-rDqWXwlggpGFtnaetKCCighsdODZmyaeBnFPcQEd0kH66w-7AryOGE9OBH3dNFUljGvtQSbZYkdQOPdJCz4Qseoueg4C2dqBKJu6IODm15n_vDPdAPEE=w2400"),
  @("palmCottage", "https://lh3.googleusercontent.com/grass-cs/AABkmLeOFKDCoRF91Qfx7-QPlCXCPeow3Qar2Tz6Qceu58yAhQya-8CuBlalNtsieqLHXNltOLi2CAixZ4WCIDUcFJKMOHY5m5ytgQcLFizfD6cQJijWh9wtZO-H4m3jjNuDpwURtRo=w2400")
)
foreach ($p in $list) {
  $out = Join-Path $dir ($p[0] + ".jpg")
  if (Test-Path $out) { Write-Host "skip" $p[0]; continue }
  Invoke-WebRequest -Uri $p[1] -OutFile $out -UserAgent "Mozilla/5.0" -UseBasicParsing
  Write-Host "ok" $p[0]
}
Write-Host "Done:" (Get-ChildItem $dir).Count "photos"
