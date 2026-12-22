-- Seedance 2.6 (video): tarifa FICTICIA del simulador (USD por segundo de salida). En modo real la tarifa se carga con `npm run load-rates`.
INSERT INTO rates (id, mode, model_id, catalog_version, rule, currency, source, source_url, evidence_note, valid_from, active_key) VALUES
  ('rate-sim-seedance-2.6', 'sim', 'seedance-2.6', '2026-12-18.2',
   '{"perSecond":{"720p":"0.10","1080p":"0.20","4k":"0.40"}}', 'USD', 'simulated', NULL,
   'Costo ficticio del simulador; no corresponde a ningún cobro real.', UTC_TIMESTAMP(3), 'sim:seedance-2.6');
