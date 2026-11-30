const express = require('express');
const app = express();
const PORT = process.env.PORT || 10000;
app.get('/', (req, res) => {
  res.send(`<html><head><title>Tesseract Demand Agent</title></head><body style="background:black;color:white;font-family:sans-serif;text-align:center;padding-top:100px;"><h1>TESSERACT</h1><p>Demand Agent is LIVE</p><p>Your agent is running.</p></body></html>`);
});
app.get('/health', (req, res) => { res.json({ status: 'ok' }); });
app.listen(PORT, () => { console.log('Agent running on port ' + PORT); });
