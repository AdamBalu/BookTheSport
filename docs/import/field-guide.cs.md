# Formát importu: průvodce soubory

- Export je složka se souborem `manifest.json` a jedním CSV za každý druh dat. Povinný je jen `customers.csv`.
- CSV je v UTF-8, oddělené čárkou, s hlavičkou s názvy sloupců z tohoto průvodce. Sloupec, který tu není, se odmítne.
- Prázdná buňka znamená, že údaj chybí.
- Soubor, který se zatím nedá nahrát, kontrola přečte a uvede jeho součty, ale import s ním neproběhne.

## manifest.json

- `formatVersion`: Verze tohoto formátu.
- `sourceLabel`: Název starého systému.
- `exportedAt`: Kdy export vznikl.
- `cutoverAt`: Okamžik přechodu. Dělí minulé a budoucí rezervace.
- `defaultVatBp`: DPH řádků, které ji nemají, v setinách procenta.
- `actingStaffMemberId`: Kdo z centra import schválil, jeho ID u nás.
- `fullExport`: Je to úplný export? Jen u úplného se chybějící řádek bere jako smazaný.

### controlTotals: součty přečtené přímo ve starém systému, nepovinné

- `customers`: Počet zákazníků.
- `futureBookings`: Počet budoucích rezervací.
- `activePasses`: Počet platných permanentek.
- `totalCredit`: Kredit celkem.
- `totalDebts`: Dluhy celkem.
- `remainingVoucherValue`: Zbývající hodnota poukazů.

## centre_settings.csv

Pravidla rezervací centra. Jeden řádek. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`hold_minutes` | celé číslo 1 až 2147483647 | ne | Jak dlouho rezervace čeká na platbu, v minutách.
`late_cancel_limit_count` | celé číslo 0 až 2147483647 | ne | Počet pozdních zrušení, po kterém platí záloha.
`late_cancel_period_days` | celé číslo 1 až 2147483647 | ne | Za kolik dní se pozdní zrušení počítají.
`late_cancel_deposit` | částka s tečkou, například `1234.50` | ne | Výše zálohy.
`max_courts_at_once` | celé číslo 1 až 2147483647 | ne | Kolik kurtů lze rezervovat najednou.
`check_in_mode` | jedna z hodnot `when_needed`, `off`, `everyone` | ne | Kdy se zákazník odbavuje na recepci.
`reminder_lead_hours` | celé číslo 1 až 2147483647 | ne | Kolik hodin předem jde připomínka.
`anonymise_after_months` | celé číslo 1 až 2147483647 | ne | Po kolika měsících bez návštěvy se profil anonymizuje.

## company.csv

Firemní údaje na dokladech. Jeden řádek. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`legal_name` | text do 200 znaků | ano | Obchodní jméno.
`ico` | text do 100 znaků | ne | IČO.
`dic` | text do 100 znaků | ne | DIČ.
`address_line_1` | text do 200 znaků | ano | První řádek adresy.
`address_line_2` | text do 200 znaků | ne | Druhý řádek adresy.
`address_line_3` | text do 200 znaků | ne | Třetí řádek adresy.
`country` | jedna z hodnot `CZ`, `SK` | ano | Země.
`vat_payer` | `true` nebo `false` | ne | Plátce DPH.

## number_series.csv

Číselné řady dokladů. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`kind` | jedna z hodnot `receipt`, `invoice`, `credit_note` | ano | Druh dokladu.
`pattern` | text do 100 znaků | ano | Vzor čísla.
`year` | celé číslo 1 až 2147483647 | ano | Rok řady.
`start_number` | celé číslo 1 až 2147483647 | ano | První číslo řady.

## activities.csv

Aktivity, například tenis nebo squash. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`name` | text do 100 znaků | ano | Název.
`sort_order` | celé číslo 0 až 2147483647 | ne | Pořadí v seznamech.
`slot_minutes` | celé číslo 1 až 2147483647 | ne | Délka základního bloku v minutách.
`min_minutes` | celé číslo 1 až 2147483647 | ne | Nejkratší rezervace v minutách.
`max_minutes` | celé číslo 1 až 2147483647 | ne | Nejdelší rezervace v minutách.
`offered_minutes` | celá čísla 1 až 1440 oddělená středníkem | ne | Nabízené délky oddělené středníkem, například 60;90.
`horizon_days` | celé číslo 1 až 2147483647 | ne | Kolik dní dopředu lze rezervovat.
`pay_later_allowed` | `true` nebo `false` | ne | Lze zaplatit později.
`sport` | jedna z hodnot `squash`, `badminton`, `tennis`, `padel`, `table_tennis`, `pickleball`, `volleyball`, `beach_volleyball`, `nohejbal`, `basketball`, `football`, `floorball`, `handball`, `bowling`, `billiards`, `climbing`, `fitness`, `group_class`, `swimming`, `ice_skating`, `sauna`, `wellness`, `massage`, `kids_club`, `custom` | ne | Předvolba sportu, například squash. Prázdné znamená odhad podle názvu, custom znamená vlastní sport.
`racket` | `true` nebo `false` | ne | Raketový sport, jen u vlastního sportu.

## resources.csv

Kurty a další místa. Kurt pro víc aktivit má víc řádků se stejným ID. Nepovinný soubor. Vadný řádek zastaví import. Jedno ID může mít víc řádků.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`name` | text do 100 znaků | ano | Název.
`activity_id` | ID ze souboru `activities` | ano | ID aktivity ze souboru activities.
`sort_order` | celé číslo 0 až 2147483647 | ne | Pořadí v seznamech.
`surface` | text do 40 znaků | ne | Povrch: klíč jako clay, český název jako antuka, nebo vlastní text.
`surface_name` | text do 40 znaků | ne | Název povrchu, jen u povrchu other.
`indoor` | `true` nebo `false` | ne | Krytý.
`floodlights` | `true` nebo `false` | ne | Má osvětlení.
`season_start` | celé číslo 101 až 1231 | ne | Začátek sezóny jako číslo, 1. března je 301.
`season_end` | celé číslo 101 až 1231 | ne | Konec sezóny jako číslo, 31. října je 1031.

## add_ons.csv

Doplňky k rezervaci. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`activity_id` | ID ze souboru `activities` | ano | ID aktivity ze souboru activities.
`name` | text do 100 znaků | ano | Název.
`price` | částka s tečkou, například `1234.50` | ano | Cena.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`unit` | jedna z hodnot `per_booking`, `per_hour` | ano | Za co se účtuje.
`online_enabled` | `true` nebo `false` | ne | Nabízí se online.
`sort_order` | celé číslo 0 až 2147483647 | ne | Pořadí v seznamech.
`vat_bp` | celé číslo 0 až 10000 | ne | DPH v setinách procenta, 21 % je 2100.

## opening_hours.csv

Otevírací doba. Jeden rozvrh má řádek za každý otevřený blok se stejným ID. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte. Jedno ID může mít víc řádků.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`resource_id` | ID ze souboru `resources` | ne | ID kurtu. Prázdné znamená celé centrum.
`valid_from` | datum `YYYY-MM-DD` | ano | Platí od.
`weekday` | celé číslo 1 až 7 | ano | Den v týdnu, pondělí je 1.
`opens_at` | čas `HH:mm` | ano | Otevírá.
`closes_at` | čas `HH:mm` | ano | Zavírá, nejpozději 24:00.

## opening_exceptions.csv

Svátky a dny s jinou otevírací dobou. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`resource_id` | ID ze souboru `resources` | ne | ID kurtu. Prázdné znamená celé centrum.
`kind` | jedna z hodnot `public_holiday`, `closed_day`, `changed_hours` | ano | Druh výjimky.
`date_from` | datum `YYYY-MM-DD` | ano | První den.
`date_to` | datum `YYYY-MM-DD` | ano | Poslední den.
`opens_at` | čas `HH:mm` | ne | Otevírá, jen u změněné doby.
`closes_at` | čas `HH:mm` | ne | Zavírá, jen u změněné doby.
`reason` | text do 500 znaků | ano | Důvod.

## closures.csv

Uzavírky kurtů. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`resource_id` | ID ze souboru `resources` | ano | ID kurtu.
`starts_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ano | Začátek.
`ends_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ano | Konec.
`reason_kind` | jedna z hodnot `repair`, `tournament`, `other` | ano | Druh důvodu.
`reason` | text do 500 znaků | ano | Důvod.

## customer_groups.csv

Zákaznické skupiny pro ceny. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`name` | text do 100 znaků | ano | Název.
`sort_order` | celé číslo 0 až 2147483647 | ne | Pořadí v seznamech.
`join_rule` | jedna z hodnot `automatic`, `manual`, `desk_verified`, `membership` | ne | Jak se člověk stane členem.
`validity_kind` | jedna z hodnot `permanent`, `until_date`, `yearly`, `months`, `document` | ne | Jak dlouho členství platí.
`valid_until_date` | datum `YYYY-MM-DD` | ne | Platí do tohoto dne, u druhu until_date.
`valid_until_month_day` | celé číslo 101 až 1231 | ne | Každoroční konec jako číslo, u druhu yearly.
`validity_months` | celé číslo 1 až 2147483647 | ne | Počet měsíců, u druhu months.
`pay_later_allowed` | `true` nebo `false` | ne | Lze zaplatit později.
`max_courts_at_once` | celé číslo 1 až 2147483647 | ne | Kolik kurtů může skupina rezervovat najednou.

## price_lists.csv

Ceníky. Ceník má řádek za každou cenu nebo příplatek se stejným ID a přenese se jako koncept. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte. Jedno ID může mít víc řádků.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`activity_id` | ID ze souboru `activities` | ano | ID aktivity ze souboru activities.
`name` | text do 100 znaků | ano | Název.
`valid_from` | datum `YYYY-MM-DD` | ano | Platí od.
`valid_to` | datum `YYYY-MM-DD` | ne | Platí do.
`unit` | jedna z hodnot `per_hour`, `per_slot` | ano | Za co je cena.
`vat_bp` | celé číslo 0 až 10000 | ano | DPH v setinách procenta, 21 % je 2100.
`line_kind` | jedna z hodnot `price`, `surcharge` | ano | Cena, nebo příplatek.
`weekdays` | celá čísla 1 až 7 oddělená středníkem | ne | Dny v týdnu oddělené středníkem, pondělí je 1.
`public_holiday` | `true` nebo `false` | ne | Platí ve svátek.
`from_time` | čas `HH:mm` | ano | Čas od.
`to_time` | čas `HH:mm` | ano | Čas do.
`group_id` | ID ze souboru `customer_groups` | ne | ID skupiny, jen u ceny.
`amount` | částka s tečkou, například `1234.50` | ano | Částka.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`surcharge_name` | text do 100 znaků | ne | Název, jen u příplatku.
`surcharge_unit` | jedna z hodnot `per_booking`, `per_hour` | ne | Za co se účtuje, jen u příplatku.

## benefit_providers.csv

Benefitní karty. Karta pro víc aktivit má víc řádků se stejným ID. Nepovinný soubor. Vadný řádek zastaví import. Jedno ID může mít víc řádků.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`name` | text do 100 znaků | ano | Název.
`mark` | text do 100 znaků | ano | Krátká značka.
`activity_id` | ID ze souboru `activities` | ano | ID aktivity ze souboru activities.
`minutes_per_card` | celé číslo 1 až 2147483647 | ano | Kolik minut pokryje jedna karta.

## products.csv

Permanentky, členství a dárkové poukazy v nabídce. Permanentka na víc aktivit má víc řádků se stejným ID. Nepovinný soubor. Vadný řádek zastaví import. Jedno ID může mít víc řádků.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`kind` | jedna z hodnot `pass`, `membership`, `gift_voucher` | ano | Druh.
`name` | text do 100 znaků | ano | Název.
`price` | částka s tečkou, například `1234.50` | ano | Cena.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`vat_bp` | celé číslo 0 až 10000 | ne | DPH v setinách procenta, 21 % je 2100. Poukaz má 0.
`validity_months` | celé číslo 1 až 2147483647 | ne | Platnost v měsících: 1, 3, 6 nebo 12. Ne u členství.
`valid_until_date` | datum `YYYY-MM-DD` | ne | Nebo platí do tohoto dne.
`period_months` | celé číslo 1 až 2147483647 | ne | Délka členství v měsících.
`group_id` | ID ze souboru `customer_groups` | ne | Skupina, kterou členství dává.
`horizon_days` | celé číslo 1 až 2147483647 | ne | O kolik dní dopředu člen rezervuje.
`free_activity_id` | ID ze souboru `activities` | ne | Aktivita volných hodin členství.
`free_minutes_per_period` | celé číslo 1 až 2147483647 | ne | Volné minuty za období členství.
`activity_id` | ID ze souboru `activities` | ne | Aktivita permanentky.
`uses` | celé číslo 1 až 2147483647 | ne | Kolik vstupů na tu aktivitu.
`minutes_per_use` | celé číslo 1 až 2147483647 | ne | Minut na jeden vstup. Prázdné: nejkratší délka aktivity.

## discount_codes.csv

Slevové kódy se zbývajícím počtem použití. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`code` | text do 200 znaků | ano | Kód.
`percent_bp` | celé číslo 0 až 10000 | ne | Sleva v setinách procenta.
`amount` | částka s tečkou, například `1234.50` | ne | Sleva v penězích.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`activity_id` | ID ze souboru `activities` | ne | Jen na tuto aktivitu.
`valid_from` | datum `YYYY-MM-DD` | ne | Platí od.
`valid_to` | datum `YYYY-MM-DD` | ne | Platí do.
`uses_remaining` | celé číslo 0 až 2147483647 | ne | Kolik použití zbývá.
`uses_per_customer` | celé číslo 1 až 2147483647 | ne | Kolikrát na zákazníka.

## customers.csv

Zákazníci. Jediný povinný soubor. Povinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`first_name` | text do 100 znaků | ne | Jméno.
`last_name` | text do 100 znaků | ne | Příjmení. Jednoslovné jméno patří sem.
`email` | text do 254 znaků | ne | E-mail. Podle něj si zákazník profil převezme při registraci.
`phone` | text do 50 znaků | ne | Telefon.
`language` | jedna z hodnot `cs`, `en` | ne | Jazyk.
`customer_number` | text do 100 znaků | ne | Zákaznické číslo. Prázdné dostane další volné.
`date_of_birth` | datum `YYYY-MM-DD` | ne | Datum narození.
`created_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ne | Kdy profil vznikl.
`last_visit_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ne | Poslední návštěva.
`blocked_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ne | Kdy byl zablokován.
`block_reason` | text do 500 znaků | ne | Důvod blokace.
`anonymised_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ne | Kdy byl anonymizován. Takový řádek nepotřebuje jméno.

## persons.csv

Další osoby na profilu, například děti. Nepovinný soubor. Vadný řádek zastaví import. Tato verze ho zatím nedokáže nahrát.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`first_name` | text do 100 znaků | ano | Jméno.
`last_name` | text do 100 znaků | ano | Příjmení.
`date_of_birth` | datum `YYYY-MM-DD` | ne | Datum narození.

## consents.csv

Souhlasy. Bez data se nepřenesou. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`kind` | jedna z hodnot `terms`, `privacy`, `marketing` | ano | Druh souhlasu.
`granted` | `true` nebo `false` | ano | Udělen, nebo odvolán.
`given_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ne | Kdy byl udělen nebo odvolán.

## customer_notes.csv

Poznámky k zákazníkům. Dlouhá se rozdělí na části. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`text` | text do 10000 znaků | ano | Text poznámky.
`created_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ne | Kdy vznikla.

## group_memberships.csv

Kdo patří do které skupiny. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`group_id` | ID ze souboru `customer_groups` | ano | ID skupiny.
`valid_from` | datum `YYYY-MM-DD` | ano | Platí od.
`valid_until` | datum `YYYY-MM-DD` | ne | Platí do. Prázdné znamená natrvalo.

## passes.csv

Permanentky zákazníků. Permanentka na víc aktivit má víc řádků se stejným ID. Nepovinný soubor. Vadný řádek zastaví import. Jedno ID může mít víc řádků.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`product_id` | ID ze souboru `products` | ano | ID produktu ze souboru products.
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`activity_id` | ID ze souboru `activities` | ano | ID aktivity ze souboru activities.
`valid_from` | datum `YYYY-MM-DD` | ano | Platí od.
`valid_until` | datum `YYYY-MM-DD` | ne | Platí do.
`uses_total` | celé číslo 1 až 2147483647 | ne | Kolik vstupů měla.
`uses_remaining` | celé číslo 0 až 2147483647 | ano | Kolik vstupů zbývá.
`minutes_per_use` | celé číslo 1 až 2147483647 | ne | Minut na jeden vstup.
`value_per_use` | částka s tečkou, například `1234.50` | ne | Hodnota jednoho vstupu.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.

## memberships.csv

Členství zákazníků. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`product_id` | ID ze souboru `products` | ano | ID produktu ze souboru products.
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`valid_from` | datum `YYYY-MM-DD` | ano | Platí od.
`valid_until` | datum `YYYY-MM-DD` | ano | Platí do.

## gift_vouchers.csv

Dárkové poukazy. Kód je tajný, u nás zůstane jen jeho otisk a poslední čtyři znaky. Bez mezer a pomlček musí mít aspoň 6 znaků; kratší než 16 se přenese s upozorněním. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`product_id` | ID ze souboru `products` | ano | ID produktu ze souboru products.
`code` | text do 200 znaků | ano | Kód poukazu.
`face_value` | částka s tečkou, například `1234.50` | ano | Hodnota poukazu.
`remaining_value` | částka s tečkou, například `1234.50` | ano | Zbývající hodnota.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`valid_until` | datum `YYYY-MM-DD` | ne | Platí do.

## bookings.csv

Rezervace, minulé i budoucí. Budoucí se musí přenést všechny. Nepovinný soubor. Vadný řádek budoucí rezervace zastaví import, minulou lze přeskočit.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`order_id` | text do 200 znaků | ne | ID objednávky, když jich víc patří k sobě.
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`resource_id` | ID ze souboru `resources` | ano | ID kurtu.
`activity_id` | ID ze souboru `activities` | ano | ID aktivity ze souboru activities.
`starts_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ano | Začátek.
`ends_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ano | Konec.
`status` | jedna z hodnot `played`, `upcoming`, `cancelled`, `no_show`, `on_hold` | ano | Stav. on_hold je rezervace čekající na platbu, ta se nepřenese.
`channel` | jedna z hodnot `online`, `desk` | ne | Kde rezervace vznikla.
`amount` | částka s tečkou, například `1234.50` | ano | Cena.
`paid_amount` | částka s tečkou, například `1234.50` | u stavu upcoming | Kolik je zaplaceno. Povinné u stavu upcoming.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`vat_bp` | celé číslo 0 až 10000 | ne | DPH v setinách procenta, 21 % je 2100.
`label` | text do 200 znaků | ne | Popis na objednávce.
`created_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ne | Kdy vznikla.
`benefit_provider_id` | ID ze souboru `benefit_providers` | ne | ID benefitní karty.
`benefit_cards` | celé číslo 1 až 2147483647 | ne | Počet uvedených karet.
`benefit_cards_used` | celé číslo 0 až 2147483647 | ne | Počet použitých karet.

## booking_participants.csv

Další účastníci rezervace. Nepovinný soubor. Vadný řádek zastaví import. Tato verze ho zatím nedokáže nahrát.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`booking_id` | ID ze souboru `bookings` | ano | ID rezervace.
`person_id` | ID ze souboru `persons` | ano | ID osoby.

## due_parts.csv

Splátky objednávky. Nepovinný soubor. Vadný řádek zastaví import. Tato verze ho zatím nedokáže nahrát.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`order_id` | text do 200 znaků | ano | ID objednávky.
`amount` | částka s tečkou, například `1234.50` | ano | Částka.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`due_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ano | Splatnost.

## visits.csv

Návštěvy. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`booking_id` | ID ze souboru `bookings` | ne | ID rezervace.
`day` | datum `YYYY-MM-DD` | ano | Den návštěvy.
`checked_in_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ne | Čas příchodu.

## debts.csv

Co zákazníci dluží. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`booking_id` | ID ze souboru `bookings` | ne | ID rezervace, ke které dluh patří.
`amount` | částka s tečkou, například `1234.50` | ano | Částka.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`due_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ano | Splatnost.
`kind` | jedna z hodnot `charge`, `fee` | ano | Platba, nebo poplatek.
`label` | text do 200 znaků | ne | Popis.

## credit_balances.csv

Kredit zákazníků k datu převodu. Nepovinný soubor. Vadný řádek zastaví import.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`balance` | částka s tečkou, například `1234.50` | ano | Zůstatek. Dluh patří do souboru debts.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`as_of` | datum `YYYY-MM-DD` | ano | Ke dni.

## past_payments.csv

Minulé platby, jen pro čtení. Řádek míří na objednávku, nebo na rezervaci. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`customer_id` | ID ze souboru `customers` | ano | ID zákazníka ze souboru customers.
`order_id` | text do 200 znaků | ne | ID objednávky.
`booking_id` | ID ze souboru `bookings` | ne | ID rezervace.
`paid_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ano | Kdy.
`amount` | částka s tečkou, například `1234.50` | ano | Částka. Vrácení je záporné.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`method_label` | text do 200 znaků | ne | Způsob platby.
`reference` | text do 200 znaků | ne | Odkaz na platbu.

## billing_documents.csv

Vydané doklady. PDF patří do složky billing_pdfs. Nepovinný soubor. Vadný řádek se může přeskočit, když to potvrdíte.

Sloupec | Typ | Povinný | Popis
--- | --- | --- | ---
`id` | text do 200 znaků | ano | Vaše vlastní ID řádku.
`number` | text do 100 znaků | ano | Číslo dokladu.
`kind` | jedna z hodnot `receipt`, `invoice`, `credit_note` | ano | Druh dokladu.
`customer_id` | ID ze souboru `customers` | ne | ID zákazníka.
`order_id` | text do 200 znaků | ne | ID objednávky.
`total` | částka s tečkou, například `1234.50` | ano | Celkem.
`currency` | kód měny | ne | Měna. Pokud je vyplněná, musí to být měna centra.
`issued_at` | čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm` | ano | Vystaveno.
`pdf_file` | název souboru bez cesty | ne | Název souboru ve složce billing_pdfs, nejvýš 20 MB.
