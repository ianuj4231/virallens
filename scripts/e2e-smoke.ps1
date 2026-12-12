$ErrorActionPreference = 'Stop'
$cookie = Join-Path ([System.IO.Path]::GetTempPath()) ('virallens-cookie-' + [guid]::NewGuid().ToString() + '.txt')
$signupFile = Join-Path ([System.IO.Path]::GetTempPath()) ('virallens-signup-' + [guid]::NewGuid().ToString() + '.json')
$questionFile = Join-Path ([System.IO.Path]::GetTempPath()) ('virallens-question-' + [guid]::NewGuid().ToString() + '.json')
$email = 'test' + (Get-Random) + '@example.com'
$signupBody = ConvertTo-Json @{ email = $email; password = 'Password123!' }
$signupBody | Set-Content -LiteralPath $signupFile -Encoding utf8
$signup = (curl.exe -s -c $cookie -H 'Content-Type: application/json' --data-binary ('@' + $signupFile) http://localhost:4000/auth/signup) | ConvertFrom-Json
$health = (curl.exe -s http://localhost:4000/health) | ConvertFrom-Json
$filePath = (Resolve-Path 'apps/api/samples/sample-policy.pdf').Path
$upload = (curl.exe -s -b $cookie -c $cookie -F ('file=@' + $filePath) -F 'name=sample-policy.pdf' http://localhost:4000/documents) | ConvertFrom-Json
Start-Sleep -Seconds 3
$documents = (curl.exe -s -b $cookie http://localhost:4000/documents) | ConvertFrom-Json
$documentId = $documents.documents[0].id
$replacement = (curl.exe -s -b $cookie -c $cookie -F ('file=@' + $filePath) ('http://localhost:4000/documents/' + $documentId + '/replace')) | ConvertFrom-Json
Start-Sleep -Seconds 3
$documentsAfterReplace = (curl.exe -s -b $cookie http://localhost:4000/documents) | ConvertFrom-Json
$questionBody = ConvertTo-Json @{ question = 'What is the cancellation period?' }
$questionBody | Set-Content -LiteralPath $questionFile -Encoding utf8
$question = (curl.exe -s -b $cookie -H 'Content-Type: application/json' --data-binary ('@' + $questionFile) http://localhost:4000/chat) | ConvertFrom-Json
$deleteId = $documents.documents[0].id
$deleteRaw = curl.exe -s --cookie $cookie --request DELETE ('http://localhost:4000/documents/' + $deleteId)
$afterDelete = (curl.exe -s -b $cookie http://localhost:4000/documents) | ConvertFrom-Json
Remove-Item -LiteralPath $cookie -Force
Remove-Item -LiteralPath $signupFile, $questionFile -Force
[pscustomobject]@{
  health = $health.ok
  email = $signup.user.email
  uploadStatus = $upload.status
  documentStatus = $documents.documents[0].status
  documentVersion = $documentsAfterReplace.documents[0].versionNumber
  answer = $question.answer
  citations = $question.citations.Count
  replacementStatus = $replacement.status
  deleteResponse = $deleteRaw
  documentsAfterDelete = $afterDelete.documents.Count
} | ConvertTo-Json -Depth 5
