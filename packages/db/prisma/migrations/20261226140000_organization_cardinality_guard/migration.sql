ALTER TABLE "organizations" ADD COLUMN "single_mode_slot" BOOLEAN;

CREATE UNIQUE INDEX "organizations_single_mode_slot_key" ON "organizations"("single_mode_slot");

CREATE OR REPLACE FUNCTION enforce_organization_cardinality() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  installed_mode "installation_mode";
  installation_count integer;
BEGIN
  SELECT count(*) INTO installation_count FROM installations;
  IF installation_count <> 1 THEN
    RAISE EXCEPTION 'organization creation requires exactly one initialized installation'
      USING ERRCODE = '23514';
  END IF;
  SELECT mode INTO installed_mode FROM installations;

  IF installed_mode IN ('self_hosted', 'managed_dedicated') THEN
    IF EXISTS (SELECT 1 FROM organizations WHERE id <> NEW.id) THEN
      RAISE EXCEPTION 'single-organization mode permits only one organization'
        USING ERRCODE = '23514';
    END IF;
    NEW.single_mode_slot := true;
    RETURN NEW;
  END IF;

  IF installed_mode = 'managed_shared'
     AND current_setting('headways.organization_provisioning', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'managed shared organization creation requires the provisioning capability'
      USING ERRCODE = '42501';
  END IF;
  NEW.single_mode_slot := NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organization_cardinality_guard
  BEFORE INSERT ON organizations
  FOR EACH ROW EXECUTE FUNCTION enforce_organization_cardinality();
