import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { CheckCode } from '../check/codes'

export type ReportLanguage = 'cs' | 'en'

interface Message {
  cs: string
  en: string
  /** For one row under the heading, with its `{row}` or `{id}`: a row number or a source id, never a person's value. */
  detail?: { cs: string; en: string }
}

const COLUMN_FIXED = {
  cs: 'Sloupec se u nás nepřenáší. Odstraňte ho z mapování.',
  en: 'We do not move this column. Remove it from the mapping.',
}
const FOLDER_PROBLEM = {
  cs: 'Složka s exportem neodpovídá formátu. Opravte ji a spusťte stage znovu.',
  en: 'The export folder does not fit the format. Fix it and run stage again.',
}

/**
 * Data migration design §6: one template per code, in plain language, each saying what to do. No template holds a person's
 * value, and none can: the report knows only the row, the source id and the column.
 */
export const MESSAGES: Readonly<Record<CheckCode, Message>> = {
  // `stage` refuses these before a row is written, so a report cannot show them. The type keeps the table whole.
  FILE_UNKNOWN: FOLDER_PROBLEM,
  FILE_MISSING: FOLDER_PROBLEM,
  COLUMN_MISSING: FOLDER_PROBLEM,
  COLUMN_DUPLICATED: FOLDER_PROBLEM,
  MANIFEST_NOT_AN_OBJECT: FOLDER_PROBLEM,
  MANIFEST_FIELD_UNKNOWN: FOLDER_PROBLEM,
  MANIFEST_FIELD_MISSING: FOLDER_PROBLEM,
  MANIFEST_FIELD_INVALID: FOLDER_PROBLEM,
  MANIFEST_VERSION_UNSUPPORTED: FOLDER_PROBLEM,
  COLUMN_UNKNOWN: COLUMN_FIXED,

  VALUE_REQUIRED: { cs: 'Chybí povinná hodnota. Doplňte ji.', en: 'A required value is missing. Fill it in.' },
  VALUE_NOT_ALLOWED: {
    cs: 'Tuto hodnotu formát nezná. Opravte ji, nebo ji doplňte do mapování.',
    en: 'The format does not know this value. Correct it or add it to the mapping.',
  },
  STATUS_UNKNOWN: {
    cs: 'Stav rezervace nepoznáváme. Doplňte ho do mapování.',
    en: 'We do not recognise the booking status. Add it to the mapping.',
  },
  TEXT_TOO_LONG: { cs: 'Text je příliš dlouhý. Zkraťte ho.', en: 'The text is too long. Shorten it.' },
  TEXT_INVALID: {
    cs: 'V textu je neplatný znak. Opravte ho ve staré evidenci.',
    en: 'The text holds an invalid character. Correct it in the old system.',
  },
  FILE_NAME_INVALID: {
    cs: 'Tady má být jen název souboru, bez cesty. Opravte ho.',
    en: 'This must be a plain file name, with no path. Correct it.',
  },
  INT_INVALID: { cs: 'Tady má být celé číslo. Opravte ho.', en: 'This must be a whole number. Correct it.' },
  INT_OUT_OF_RANGE: { cs: 'Číslo je mimo povolený rozsah. Opravte ho.', en: 'The number is out of range. Correct it.' },
  BOOL_INVALID: { cs: 'Tady má být true, nebo false. Opravte to.', en: 'This must be true or false. Correct it.' },
  DATE_INVALID: {
    cs: 'Datum nejde přečíst. Má mít tvar RRRR-MM-DD. Opravte ho.',
    en: 'The date cannot be read. It must look like YYYY-MM-DD. Correct it.',
  },
  INSTANT_INVALID: {
    cs: 'Čas nejde přečíst. Opravte ho podle popisu formátu.',
    en: 'The time cannot be read. Correct it as the format guide says.',
  },
  TIME_INVALID: {
    cs: 'Čas nejde přečíst. Má mít tvar HH:MM. Opravte ho.',
    en: 'The time cannot be read. It must look like HH:MM. Correct it.',
  },
  MONEY_INVALID: {
    cs: 'Částka nejde přečíst. Má mít tvar 1234.50. Opravte ji.',
    en: 'The amount cannot be read. It must look like 1234.50. Correct it.',
  },
  MONEY_TOO_MANY_DECIMALS: {
    cs: 'Částka má víc desetinných míst, než měna dovoluje. Opravte ji.',
    en: 'The amount has more decimals than the currency allows. Correct it.',
  },
  MONEY_NEGATIVE: { cs: 'Částka nemůže být záporná. Opravte ji.', en: 'The amount cannot be negative. Correct it.' },
  CREDIT_NEGATIVE: {
    cs: 'Kredit nemůže být záporný. Pokud zákazník dluží, patří to do souboru debts.',
    en: 'Credit cannot be negative. If the customer owes money, it belongs in the debts file.',
  },
  CURRENCY_MISMATCH: {
    cs: 'Měna se liší od měny centra. Opravte ji, nebo řádek odstraňte.',
    en: "The currency differs from the centre's. Correct it or remove the row.",
  },

  NAME_MISSING: {
    cs: 'Chybí jméno. Doplňte ho, nebo řádek odstraňte.',
    en: 'The name is missing. Add it or remove the row.',
  },
  PHONE_INVALID: {
    cs: 'Telefon nejde přečíst. Zákazník se přenese bez telefonu. Pokud ho máte správně, opravte ho ve staré evidenci.',
    en: 'The phone cannot be read. The customer moves with no phone. If you have the right number, correct it in the old system.',
  },
  EMAIL_INVALID: {
    cs: 'E-mail nejde přečíst. Zákazník se přenese bez e-mailu. Pokud ho máte správně, opravte ho ve staré evidenci.',
    en: 'The e-mail cannot be read. The customer moves with no e-mail. If you have the right address, correct it in the old system.',
  },
  LOCAL_TIME_MISSING: {
    cs: 'Tento čas ten den neexistoval, hodiny se posouvaly dopředu. Opravte ho.',
    en: 'This time did not exist that day, because the clocks went forward. Correct it.',
  },
  LOCAL_TIME_AMBIGUOUS: {
    cs: 'Tento čas byl ten den dvakrát, hodiny se posouvaly zpět. Použije se první. Pokud to nesedí, napište čas s posunem od UTC.',
    en: 'This time happened twice that day, because the clocks went back. The first is used. If that is wrong, give the time with its UTC offset.',
  },
  TIME_RANGE_INVALID: {
    cs: 'Konec není po začátku. Opravte jeden z časů.',
    en: 'The end is not after the start. Correct one of the times.',
  },
  STATUS_CONTRADICTS_CUTOVER: {
    cs: 'Stav nesedí s časem: minulá rezervace je budoucí, nebo budoucí už odehraná. Opravte stav, nebo okamžik přechodu.',
    en: 'The status and the time disagree: a past booking is upcoming, or a future one is played. Correct the status or the moment of the move.',
  },
  HOLD_NOT_MOVED: {
    cs: 'Rezervace čeká na platbu. Nepřenese se: ve starém systému ji dokončete nebo zrušte.',
    en: 'The booking is waiting for payment. It does not move: finish or cancel it in the old system.',
  },
  PAID_ABOVE_AMOUNT: {
    cs: 'Zaplaceno je víc, než rezervace stojí. Opravte jedno z toho. Pokud zákazník opravdu přeplatil, vyřešte rozdíl ve starém systému.',
    en: 'More was paid than the booking costs. Correct one of them. If the customer really overpaid, settle the difference in the old system.',
  },
  CONSENT_WITHOUT_DATE: {
    cs: 'Souhlas nemá datum, proto se nepřenese. Zákazník bude veden bez marketingového souhlasu.',
    en: 'The consent has no date, so it does not move. The customer stays without marketing consent.',
  },
  PASS_REMAINING_ABOVE_TOTAL: {
    cs: 'Zbývá víc vstupů, než permanentka měla.',
    en: 'More entries remain than the pass ever had.',
  },
  DISCOUNT_CODE_SHORT: {
    cs: 'Tento slevový kód je krátký, takže se dá snáz uhodnout. Přenese se, jak je. Pokud ho už nepotřebujete, po spuštění ho archivujte.',
    en: 'This discount code is short, so it is easier to guess. It moves as it is. If you no longer need it, archive it after opening.',
  },
  VOUCHER_CODE_SHORT: {
    cs: 'Kód poukazu má bez mezer a pomlček méně než 6 znaků, takže se dá uhodnout, a takhle přenést nejde. Držitel musí dostat nový poukaz s delším kódem a ten uveďte v souboru.',
    en: 'Without spaces and dashes the voucher code has fewer than 6 characters, so it can be guessed, and it cannot move like this. The holder needs a new voucher with a longer code: put that one in the file.',
  },
  VOUCHER_CODE_WEAK: {
    cs: 'Kód poukazu je kratší než kódy, které vydáváme. Poukaz se přenese a platí na vytištěný kód. Kratší kód se dá snáz uhodnout, proto ho po spuštění nevydávejte znovu.',
    en: 'The voucher code is shorter than the codes we issue. The voucher moves and works by its printed code. A shorter code is easier to guess, so do not hand it out again after opening.',
  },
  SERIES_YEAR_PAST_CUTOVER: {
    cs: 'Rok číselné řady je až po přechodu. Řada se posouvá jen dopředu, takže by se k dnešnímu roku už nevrátila. Uveďte rok, ve kterém řada teď je.',
    en: 'The year of the number series is after the cutover. A series only moves forward, so it would never come back to this year. Give the year the series is in now.',
  },
  PAYMENT_WITHOUT_TARGET: {
    cs: 'Platba nemíří na objednávku ani na rezervaci, proto se nepřenese. Doplňte jedno z toho.',
    en: 'The payment points at no order and no booking, so it does not move. Fill in one of them.',
  },

  SPORT_MATCHED: {
    cs: 'Podle názvu patří k předvolbě sportu. Název zůstane, jak je. Nesedí to? Vyplňte sloupec sport.',
    en: 'The name fits a sport preset. The name stays as it is. Not right? Fill in the sport column.',
    detail: { cs: '{preset}', en: '{preset}' },
  },
  SPORT_DOUBTFUL: {
    cs: 'Název se předvolbě jen podobá, sport se přenese jako vlastní. Sedí to? Vyplňte sloupec sport.',
    en: 'The name only resembles a preset, so the sport moves as a custom one. If it is right, fill in the sport column.',
    detail: { cs: 'Možná {suggestion}', en: 'Perhaps {suggestion}' },
  },
  SPORT_KEPT_CUSTOM: {
    cs: 'Název neodpovídá žádné předvolbě, sport se přenese jako vlastní. Předvolbu lze doplnit do sloupce sport nebo vybrat po importu.',
    en: 'The name fits no preset, so the sport moves as a custom one. Add a preset in the sport column or choose one after the import.',
  },
  SPORT_ALSO_LIVE: {
    cs: 'Tento sport už v centru je pod jiným názvem. Vznikne další. Je to tentýž? Použijte v souboru jeho název.',
    en: 'This sport is already in the centre under another name. Another one will be created. If it is the same, use its name in the file.',
    detail: { cs: '{preset}', en: '{preset}' },
  },
  SURFACE_MATCHED: {
    cs: 'Povrch jsme přiřadili podle názvu.',
    en: 'The surface was matched by its name.',
    detail: { cs: '{surface}', en: '{surface}' },
  },
  SURFACE_KEPT_CUSTOM: {
    cs: 'Tento povrch formát nezná. Kurt dostane povrch Jiný s tímto názvem.',
    en: 'The format does not know this surface. The court gets the surface Other with this name.',
  },

  ID_REPEATED: {
    cs: 'Stejné ID je v souboru víckrát. Každý řádek musí mít své. Opravte to.',
    en: 'The same id appears more than once in the file. Every row needs its own. Correct it.',
  },
  CUSTOMER_UNKNOWN: {
    cs: 'Odkazuje na zákazníka, který v souboru customers není.',
    en: 'It points at a customer who is not in the customers file.',
    detail: { cs: 'Zákazník {id}.', en: 'Customer {id}.' },
  },
  RESOURCE_UNKNOWN: {
    cs: 'Kurt tu není. Přidejte ho do resources, klidně jako už nepoužívaný.',
    en: 'This court is not here. Add it to resources, even as one no longer in use.',
    detail: { cs: 'Kurt {id}.', en: 'Court {id}.' },
  },
  REFERENCE_UNKNOWN: {
    cs: 'Odkazuje na řádek, který v exportu není nebo se nepřenese. Doplňte ho, nebo odkaz opravte.',
    en: 'It points at a row that is not in the export or does not move. Add it or correct the link.',
    detail: { cs: 'Odkaz {id}.', en: 'Link {id}.' },
  },
  EMAIL_SHARED_DIFFERENT_NAMES: {
    cs: 'Tento e-mail má víc lidí. Dostane ho ten, kdo má nejnovější návštěvu. Ostatní se přenesou bez e-mailu. Chcete to jinak? Upravte e-mail v souboru.',
    en: 'Several people have this e-mail. The one with the latest visit gets it. The others move with no e-mail. Want it otherwise? Change the e-mail in the file.',
    detail: { cs: 'E-mail dostane řádek {row}.', en: 'Row {row} gets the e-mail.' },
  },
  CUSTOMER_DUPLICATE_MERGED: {
    cs: 'Stejný člověk je v souboru dvakrát. Přenese se jako jeden profil a jeho kredit i rezervace se sečtou.',
    en: 'The same person is in the file twice. They move as one profile, with credit and bookings added up.',
    detail: { cs: 'Spojí se s řádkem {row}.', en: 'Joined with row {row}.' },
  },
  CUSTOMER_NUMBER_REPEATED: {
    cs: 'Stejné zákaznické číslo mají různí lidé. Opravte ho.',
    en: 'Different people have the same customer number. Correct it.',
  },
  MEMBERSHIP_OVERLAP: {
    cs: 'Dvě členství stejného zákazníka ve stejné skupině se překrývají. Přenese se to delší.',
    en: 'Two memberships of one customer in one group overlap. The longer one moves.',
    detail: { cs: 'Přenese se řádek {row}.', en: 'Row {row} moves.' },
  },
  MEMBERSHIP_GROUP_HELD: {
    cs: 'Zákazník už v těchto dnech skupinu tohoto členství má. Členství se přenese, druhý záznam ve skupině nevznikne.',
    en: "The customer already holds this membership's group on these days. The membership moves, with no second row in the group.",
  },
  HOLDING_PRODUCT_KIND: {
    cs: 'Tento řádek odkazuje na produkt jiného druhu. Opravte product_id, nebo druh produktu.',
    en: 'This row names a product of another kind. Correct product_id, or the kind of the product.',
  },
  VOUCHER_CODE_REPEATED: {
    cs: 'Stejný kód poukazu je tu dvakrát. Velikost písmen, mezery a pomlčky se nepočítají. Jeden z nich musí pryč.',
    en: 'One voucher code is here twice. Case, spaces and dashes do not count. One of them must go.',
  },
  BOOKING_OVERLAP: {
    cs: 'Dvě budoucí rezervace stejného kurtu se překrývají. Jedna z nich musí pryč, jinak by platila obě.',
    en: 'Two future bookings of one court overlap. One of them must go, or both would stand.',
    detail: { cs: 'Překrývá se s řádkem {row}.', en: 'Overlaps row {row}.' },
  },

  CUSTOMER_NUMBER_TAKEN: {
    cs: 'Toto zákaznické číslo už tady má někdo jiný. Opravte ho.',
    en: 'Someone else here already has this customer number. Correct it.',
  },
  BOOKING_OVERLAP_LIVE: {
    cs: 'Kurt je v tu dobu už tady rezervovaný. Jedna z rezervací musí pryč.',
    en: 'The court is already booked here at that time. One of the bookings must go.',
  },
  ORDER_OF_TWO_CUSTOMERS: {
    cs: 'Budoucí rezervace je v objednávce s jiným zákazníkem. Objednávka patří jednomu člověku: rozdělte ji, nebo opravte zákazníka.',
    en: 'A future booking shares an order with another customer. An order belongs to one person: split it or correct the customer.',
  },
  PDF_NOT_FOUND: {
    cs: 'Soubor uvedený u dokladu ve složce billing_pdfs není. Doplňte ho, jinak se doklad nepřenese.',
    en: 'The file this document names is not in the billing_pdfs folder. Add it, or the document does not move.',
  },
  PDF_TOO_LARGE: {
    cs: 'PDF dokladu je větší než 20 MB. Zmenšete ho, jinak se doklad nepřenese.',
    en: 'The PDF of this document is larger than 20 MB. Make it smaller, or the document does not move.',
  },
  PDF_INVALID: {
    cs: 'Soubor uvedený u dokladu není PDF. Opravte ho, jinak se doklad nepřenese.',
    en: 'The file this document names is not a PDF. Correct it, or the document does not move.',
  },
  DOCUMENT_NUMBER_REPEATED: {
    cs: 'Toto číslo dokladu už má jiný řádek souboru. Přenese se jen ten první.',
    en: 'Another row of the file has this document number. Only the first one moves.',
  },
  HISTORY_CHANGED_KEPT: {
    cs: 'Ve starém systému se tento minulý záznam změnil. Zůstane tak, jak se přenesl.',
    en: 'This past record changed in the old system. It stays as it was moved.',
  },
  HISTORY_BECAME_FUTURE: {
    cs: 'Tuto rezervaci jsme přenesli jako minulou nebo zrušenou a teď má být budoucí. Minulý záznam se nemění, takže by se ztratila, i s tím, co je zaplaceno. V souboru původní řádek nechte, jak byl, a rezervaci uveďte jako nový řádek s novým ID.',
    en: 'We moved this booking as past or cancelled, and now it is upcoming. A past record never changes, so it would be lost, with whatever was paid. In the file, leave the original row as it was, and list the booking as a new row with a new id.',
  },
  BOOKING_CHANGED_KEPT: {
    cs: 'Tato rezervace se změnila ve starém systému i tady. Zůstane naše verze.',
    en: 'This booking changed in the old system and here. Our version stays.',
  },
  DOCUMENT_NUMBER_STRAY: {
    cs: 'Číslo dokladu nesedí na vzor řady, na rok svého vystavení nebo je z roku po přechodu. Doklad se přenese se svým číslem, ale řadu neposune. Je-li to skutečné číslo řady, zvyšte po přenosu její další číslo v nastavení.',
    en: 'The document number does not fit the pattern of the series or the year it was issued, or its year is after the cutover. The document moves with its number but does not move the series. If it really is a number of the series, raise its next number in the settings after the load.',
  },
  BOOKING_PARTY_CHANGED: {
    cs: 'U rezervace, kterou už tady máme, se změnil zákazník nebo aktivita. To nejde přenést: objednávka i zaplacené peníze patří tomu původnímu. V souboru dejte původnímu řádku stav cancelled a paid_amount 0 a rezervaci uveďte jako nový řádek s novým ID.',
    en: 'A booking we already hold has another customer or activity. That cannot be moved: the order and the money paid belong to the original. In the file, give the original row status cancelled and paid_amount 0, and list the booking as a new row with a new id.',
  },
  PROFILE_OURS_WINS: {
    cs: 'Tento profil už někdo převzal nebo upravil. Doplní se jen chybějící údaje, nic se nepřepíše.',
    en: 'Someone has claimed or edited this profile. Only missing details are filled in, nothing is overwritten.',
  },
  CONFIG_INVALID: {
    cs: 'Tuto hodnotu by nastavení u nás nepřijalo. Opravte ji v souboru.',
    en: 'Our settings would not accept this value. Correct it in the file.',
  },
  PRICE_LIST_INVALID: {
    cs: 'Tento ceník by u nás nešel uložit, například se v něm překrývají časy. Přenese se bez něj: opravte ho, nebo ho nastavte ručně.',
    en: 'This price list could not be saved here, for example because its times overlap. The move goes on without it: correct it, or set it up by hand.',
  },
  CONFIG_OURS_WINS: {
    cs: 'Toto nastavení se změnilo ve starém systému. Zůstane to, co je tady.',
    en: 'This setting changed in the old system. What is here stays.',
  },
  DEBT_BOOKING_INVALID: {
    cs: 'Dluh může patřit jen k minulé rezervaci téhož zákazníka. Budoucí rezervace svůj nedoplatek nese sama, takže by se počítal dvakrát. Opravte booking_id, nebo ho nechte prázdné.',
    en: 'A debt can belong only to a past booking of the same customer. A future booking carries what it still owes itself, so this would count twice. Correct booking_id, or leave it empty.',
  },
  MONEY_CHANGED_AFTER_LOAD: {
    cs: 'Tato částka se od minulého přenosu změnila a nejde ji upravit automaticky. Vyřešte ji ručně.',
    en: 'This amount changed since the last move and cannot be adjusted automatically. Resolve it by hand.',
  },
  DELETED_BOOKING_CANCELLED: {
    cs: 'Tato budoucí rezervace v exportu už není. Zruší se, bez e-mailu.',
    en: 'This future booking is no longer in the export. It is cancelled, with no e-mail.',
  },
  DELETED_CUSTOMER_KEPT: {
    cs: 'Tento zákazník v exportu už není. Zůstane tady, jak je.',
    en: 'This customer is no longer in the export. They stay here as they are.',
  },
  DELETED_MEMBERSHIP_KEPT: {
    cs: 'Toto členství v exportu už není. Zůstane tady, jak je, do svého konce.',
    en: 'This membership is no longer in the export. It stays here as it is, until it ends.',
  },
  DELETED_MONEY_ROW: {
    cs: 'Tato částka v exportu už není, ale tady je otevřená. Vyřešte ji ručně.',
    en: 'This amount is no longer in the export, but it is open here. Resolve it by hand.',
  },

  ERASED_EMAIL_DROPPED: {
    cs: 'Tento e-mail patřil člověku, který byl u nás smazán. Zákazník se přenese bez e-mailu a e-mail se nikomu nevrátí. Doplnit ho může recepce, když ho zákazník sám uvede.',
    en: 'This e-mail belonged to someone erased here. The customer moves with no e-mail, and it comes back on nobody. Reception can add one if the customer gives it.',
  },
  ERASED_EMAIL_NOT_MOVED: {
    cs: 'Tento e-mail patřil člověku, který byl u nás smazán, a toto ID neznáme. Může to být stejný člověk, proto se řádek nepřenese. Je to někdo jiný? Vymažte e-mail v souboru a spusťte stage znovu.',
    en: 'This e-mail belonged to someone erased here, and we do not know this id. It may be the same person, so the row does not move. If it is someone else, blank the e-mail in the file and run stage again.',
  },
  ERASED_EMAIL_OPEN_MONEY: {
    cs: 'Tento e-mail patřil člověku, který byl u nás smazán, a toto ID neznáme. Řádek má budoucí rezervaci nebo otevřené peníze, takže ho nejde jen vynechat. Zjistěte, kdo to je. Někdo jiný: vymažte e-mail v souboru. Stejný člověk: vyřešte peníze ve starém systému a jeho řádky odstraňte. Pak spusťte stage znovu.',
    en: 'This e-mail belonged to someone erased here, and we do not know this id. The row has a future booking or open money, so it cannot just be left out. Find out who it is. Someone else: blank the e-mail in the file. The same person: settle the money in the old system and remove their rows. Then run stage again.',
  },

  MODULE_OFF_LIVE: {
    cs: 'Modul {module} je v tomto centru vypnutý, ale tyto řádky jsou živé. Zapněte ho v konzoli, nebo je vyřešte ve starém systému.',
    en: 'Module {module} is off at this centre, but these rows are live. Turn it on in the console, or settle them in the old system.',
  },
  MODULE_OFF_HISTORY: {
    cs: 'Modul {module} je vypnutý. Řádky se přenesou, ale nebudou vidět, dokud ho nezapnete. Zákazník je najde ve své kopii dat.',
    en: "Module {module} is off. These rows will move, but won't show until it is turned on. The customer finds them in their data copy.",
  },
  MODULE_OFF_CONFIG: {
    cs: 'Modul {module} je vypnutý. Nastavení se přenese a zůstane skryté.',
    en: 'Module {module} is off. These settings will move and stay hidden.',
  },

  ACTING_STAFF_UNKNOWN: {
    cs: 'V manifestu je pracovník, který v tomto centru není. Doplňte ID správce centra, který import schválil.',
    en: 'The manifest names a staff member who is not at this centre. Give the id of the centre admin who approved the import.',
  },
  FILE_NOT_LOADABLE_YET: {
    cs: 'Tento export má soubor, který tato verze ještě neumí nahrát. Kontrola ho projde, ale spuštění odmítne, dokud v něm jsou řádky.',
    en: 'This export has a file this release cannot load yet. The check reads it, but the commit refuses while it holds rows.',
  },
}

/** Centre modules design §3. */
export const MODULE_NAMES: Readonly<Record<CentreModuleEnum, Readonly<Record<ReportLanguage, string>>>> = {
  [CentreModuleEnum.RESERVATIONS]: { cs: 'Rezervace', en: 'Reservations' },
  [CentreModuleEnum.PASSES]: { cs: 'Permanentky a členství', en: 'Passes and memberships' },
  [CentreModuleEnum.VOUCHERS]: { cs: 'Poukazy a slevové kódy', en: 'Vouchers and discount codes' },
  [CentreModuleEnum.CREDIT]: { cs: 'Kredit', en: 'Credit' },
  [CentreModuleEnum.ONLINE_PAYMENTS]: { cs: 'Online platby', en: 'Online payments' },
  [CentreModuleEnum.STUDENT_STATUS]: { cs: 'Studentský status', en: 'Student status' },
  [CentreModuleEnum.BENEFIT_CARDS]: { cs: 'Benefitní karty', en: 'Benefit cards' },
  [CentreModuleEnum.CHECK_IN]: { cs: 'Check-in', en: 'Check-in' },
}

/** Design §6: count only, and no row of its own. */
export const erasedCopy = (language: ReportLanguage, count: number): string =>
  language === 'cs'
    ? `${String(count)} lidí bylo u nás smazáno na jejich žádost, proto se znovu nepřenesou.`
    : `${String(count)} people were erased here at their request, so they do not move again.`
