-- Marca: iCortes -> iDCortes. Domínio: icortes.idsystem.cloud -> cortes.idsystem.cloud.
UPDATE "system_settings"
SET "value" = REPLACE("value", 'icortes.idsystem.cloud', 'cortes.idsystem.cloud')
WHERE "value" LIKE '%icortes.idsystem.cloud%';

UPDATE "system_settings"
SET "value" = 'iDCortes'
WHERE "key" = 'system_name' AND "value" = 'iCortes';
