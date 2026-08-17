#!/bin/bash
# ---------------------------------------------------------------------------
# Simple smoke-test script for the Complaint Management API.
# Run the server first (npm start), then in another terminal run:
#   bash api-tests.sh
# Take a screenshot of this terminal output as your API testing evidence.
# ---------------------------------------------------------------------------

BASE="http://localhost:5050/api"

echo -e "\n== 1. Health check =="
curl -s -X GET "$BASE/health" | json_pp 2>/dev/null || curl -s -X GET "$BASE/health"

echo -e "\n\n== 2. Get meta (categories/statuses/priorities) =="
curl -s -X GET "$BASE/meta"

echo -e "\n\n== 3. Get all complaints (seeded data) =="
curl -s -X GET "$BASE/complaints"

echo -e "\n\n== 4. Create a valid complaint (expect 201) =="
CREATE_RESPONSE=$(curl -s -X POST "$BASE/complaints" \
  -H "Content-Type: application/json" \
  -d '{
        "residentName": "Test User",
        "roomNumber": "D-101",
        "contact": "9000011111",
        "category": "Electricity",
        "description": "Power socket in the room is not working.",
        "priority": "High"
      }')
echo "$CREATE_RESPONSE"
NEW_ID=$(echo "$CREATE_RESPONSE" | grep -o '"id":[0-9]*' | head -1 | grep -o '[0-9]*')

echo -e "\n\n== 5. Create an INVALID complaint (missing fields, expect 400) =="
curl -s -X POST "$BASE/complaints" \
  -H "Content-Type: application/json" \
  -d '{ "residentName": "" }'

echo -e "\n\n== 6. Get single complaint by id ($NEW_ID) =="
curl -s -X GET "$BASE/complaints/$NEW_ID"

echo -e "\n\n== 7. Get a non-existent complaint (expect 404) =="
curl -s -X GET "$BASE/complaints/999999"

echo -e "\n\n== 8. Update complaint ($NEW_ID) via PUT =="
curl -s -X PUT "$BASE/complaints/$NEW_ID" \
  -H "Content-Type: application/json" \
  -d '{ "description": "Power socket sparked once, needs urgent attention." }'

echo -e "\n\n== 9. Update status WITHOUT owner PIN (expect 401) =="
curl -s -X PATCH "$BASE/complaints/$NEW_ID/status" \
  -H "Content-Type: application/json" \
  -d '{ "status": "In Progress" }'

echo -e "\n\n== 9b. Update status with WRONG owner PIN (expect 401) =="
curl -s -X PATCH "$BASE/complaints/$NEW_ID/status" \
  -H "Content-Type: application/json" \
  -d '{ "status": "In Progress", "pin": "0000" }'

echo -e "\n\n== 9c. Update status with CORRECT owner PIN (expect 200) =="
curl -s -X PATCH "$BASE/complaints/$NEW_ID/status" \
  -H "Content-Type: application/json" \
  -d '{ "status": "In Progress", "pin": "1234" }'

echo -e "\n\n== 9d. Mark as Resolved with correct PIN — should stamp resolvedAt =="
curl -s -X PATCH "$BASE/complaints/$NEW_ID/status" \
  -H "Content-Type: application/json" \
  -d '{ "status": "Resolved", "pin": "1234" }'

echo -e "\n\n== 10. Invalid status update (expect 400, even with correct PIN) =="
curl -s -X PATCH "$BASE/complaints/$NEW_ID/status" \
  -H "Content-Type: application/json" \
  -d '{ "status": "Not A Real Status", "pin": "1234" }'

echo -e "\n\n== 11. Search/filter complaints (category=Electricity) =="
curl -s -X GET "$BASE/complaints?category=Electricity"

echo -e "\n\n== 12. Delete complaint ($NEW_ID) WITHOUT PIN (expect 401) =="
curl -s -X DELETE "$BASE/complaints/$NEW_ID"

echo -e "\n\n== 12b. Delete complaint ($NEW_ID) with correct PIN (expect 200) =="
curl -s -X DELETE "$BASE/complaints/$NEW_ID" \
  -H "Content-Type: application/json" \
  -d '{ "pin": "1234" }'

echo -e "\n\n== 13. Confirm deletion (expect 404) =="
curl -s -X GET "$BASE/complaints/$NEW_ID"

echo -e "\n\nDone."
