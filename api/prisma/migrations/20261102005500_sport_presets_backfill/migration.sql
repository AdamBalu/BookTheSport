-- Matches old free-text names to a preset. Writes sport_preset only: the name is never touched, and a name that matches
-- nothing stays custom. The mirror of sportNameKey in src/catalogue/presets/preset-match.ts, as it stood at this migration.
-- Both cases are translated before lower(), because lower() leaves Š alone under a C locale.
CREATE FUNCTION sport_name_key(raw text) RETURNS text LANGUAGE sql IMMUTABLE AS $fn$
  SELECT btrim(regexp_replace(regexp_replace(regexp_replace(
    lower(translate(raw,
      'áäčďéěíĺľňóôŕřšťúůýžÁÄČĎÉĚÍĹĽŇÓÔŔŘŠŤÚŮÝŽ',
      'aacdeeillnoorrstuuyzAACDEEILLNOORRSTUUYZ')),
    '[^a-z0-9]+', ' ', 'g'),
    '\m(kurt|kurty|kurtu|hala|haly|halu|hale|venku|venkovni|vnitrni|kryty|kryta|na|pro|deti|detsky|detska|detske|junior|juniori|clenove|trenink|treninky|pronajem|rezervace|antuka|koberec|beton|court|courts|indoor|outdoor|hall|[0-9]+)\M',
    ' ', 'g'),
    '\s+', ' ', 'g'));
$fn$;

-- RLS is on, so the owner writes each centre under its own app.centre_id. A row an admin already marked as a custom racket
-- sport stays custom: a preset beside the mark would break catalogue_activity_racket_custom and abort the whole deploy.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT id FROM centre LOOP
    PERFORM set_config('app.centre_id', c.id::text, true);
    UPDATE catalogue_activity a
    SET sport_preset = m.preset::sport_preset, updated_at = now()
    FROM (VALUES
      ('squash', 'squash'), ('skvos', 'squash'), ('squas', 'squash'), ('squosh', 'squash'), ('skvash', 'squash'),
      ('squashove', 'squash'), ('squashovy', 'squash'),
      ('badminton', 'badminton'), ('badmington', 'badminton'), ('badmiton', 'badminton'), ('badmintn', 'badminton'),
      ('badmintonove', 'badminton'),
      ('tenis', 'tennis'), ('tennis', 'tennis'), ('tenisove', 'tennis'), ('tenisovy', 'tennis'),
      ('padel', 'padel'), ('padl', 'padel'), ('paddle', 'padel'), ('paddel', 'padel'), ('padelove', 'padel'),
      ('stolni tenis', 'table_tennis'), ('stolni tennis', 'table_tennis'), ('table tennis', 'table_tennis'),
      ('ping pong', 'table_tennis'), ('pingpong', 'table_tennis'),
      ('pickleball', 'pickleball'), ('pikleball', 'pickleball'), ('piklbal', 'pickleball'), ('pickle ball', 'pickleball'),
      ('volejbal', 'volleyball'), ('volleyball', 'volleyball'), ('odbijena', 'volleyball'),
      ('beach volejbal', 'beach_volleyball'), ('beachvolejbal', 'beach_volleyball'),
      ('beach volleyball', 'beach_volleyball'), ('plazovy volejbal', 'beach_volleyball'), ('beach', 'beach_volleyball'),
      ('nohejbal', 'nohejbal'), ('nohec', 'nohejbal'),
      ('basketbal', 'basketball'), ('basketball', 'basketball'), ('kosikova', 'basketball'),
      ('fotbal', 'football'), ('football', 'football'), ('kopana', 'football'), ('mala kopana', 'football'),
      ('futsal', 'football'), ('minifotbal', 'football'),
      ('florbal', 'floorball'), ('floorball', 'floorball'),
      ('hazena', 'handball'), ('handball', 'handball'),
      ('bowling', 'bowling'), ('bouling', 'bowling'),
      ('kulecnik', 'billiards'), ('billiard', 'billiards'), ('biliard', 'billiards'), ('billiards', 'billiards'),
      ('lezeni', 'climbing'), ('climbing', 'climbing'), ('boulder', 'climbing'), ('bouldering', 'climbing'),
      ('lezecka stena', 'climbing'), ('horolezecka stena', 'climbing'),
      ('fitness', 'fitness'), ('fitko', 'fitness'), ('posilovna', 'fitness'), ('gym', 'fitness'), ('fitcentrum', 'fitness'),
      ('skupinove lekce', 'group_class'), ('lekce', 'group_class'), ('aerobik', 'group_class'), ('aerobic', 'group_class'),
      ('spinning', 'group_class'), ('joga', 'group_class'), ('yoga', 'group_class'), ('pilates', 'group_class'),
      ('zumba', 'group_class'), ('group classes', 'group_class'),
      ('plavani', 'swimming'), ('bazen', 'swimming'), ('swimming', 'swimming'), ('pool', 'swimming'),
      ('brusleni', 'ice_skating'), ('ice skating', 'ice_skating'), ('klusiste', 'ice_skating'),
      ('sauna', 'sauna'), ('sauny', 'sauna'), ('saunovani', 'sauna'),
      ('wellness', 'wellness'), ('welness', 'wellness'), ('virivka', 'wellness'), ('whirlpool', 'wellness'),
      ('masaz', 'massage'), ('masaze', 'massage'), ('massage', 'massage'),
      ('koutek', 'kids_club'), ('herna', 'kids_club'), ('kids club', 'kids_club'), ('kids', 'kids_club')
    ) AS m(alias, preset)
    WHERE a.centre_id = c.id AND a.sport_preset IS NULL AND NOT a.custom_racket AND m.alias = sport_name_key(a.name);
  END LOOP;
END $$;

DROP FUNCTION sport_name_key(text);
