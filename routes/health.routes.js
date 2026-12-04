const express = require("express");
const { getHealth, getLiveness } = require("../controllers/health.controller");

const router = express.Router();

// Readiness (database + Redis): deploys, load balancers and the uptime check use this
router.get("/", getHealth);
// Liveness (process only): the container health check, so a Redis blip doesn't restart the API
router.get("/live", getLiveness);

module.exports = router;
