"""Language presentation is separate from immutable reports, prices and human-authored notes."""

import json
from collections import Counter
from contextvars import ContextVar

LANGUAGE = ContextVar("response_language", default="en")


def language():
    return LANGUAGE.get()


def choose_language(header):
    choices = []
    for position, part in enumerate((header or "en").split(",")):
        name, *parameters = part.strip().lower().split(";")
        quality = 1.0
        try:
            for parameter in parameters:
                if parameter.strip().startswith("q="):
                    quality = float(parameter.strip()[2:])
        except ValueError:
            continue
        base = name.split("-")[0]
        if base in {"en", "el"} and 0 < quality <= 1:
            choices.append((quality, -position, base))
    return max(choices)[2] if choices else "en"


ERROR_EL = {
    "payment_pending": "Το εγκεκριμένο υπόλοιπο δεσμεύεται από εκκρεμή πληρωμή.",
    "already_paid": "Δεν απομένει διαθέσιμο εγκεκριμένο υπόλοιπο για πληρωμή.",
    "unauthorized": "Απαιτείται έγκυρη συνεδρία ή κλειδί API.",
    "session_expired": "Η συνεδρία έληξε. Συνδεθείτε ξανά.",
    "invalid_credentials": "Το όνομα χρήστη ή ο κωδικός πρόσβασης δεν είναι σωστός.",
    "login_rate_limited": "Πολλές αποτυχημένες προσπάθειες σύνδεσης. Δοκιμάστε αργότερα.",
    "login_not_configured": "Η σύνδεση χρηστών δεν έχει ρυθμιστεί.",
    "forbidden": "Ο ρόλος σας δεν επιτρέπει αυτή την ενέργεια.",
    "invoice_not_found": "Το τιμολόγιο δεν βρέθηκε.",
    "not_found": "Ο πόρος δεν βρέθηκε.",
    "validation_error": "Το αίτημα δεν συμφωνεί με το συμβόλαιο του API.",
    "stale_version": "Το τιμολόγιο άλλαξε. Ανανεώστε τα δεδομένα πριν συνεχίσετε.",
    "invoice_locked": "Το τιμολόγιο έχει εκκρεμή ενέργεια ή αλλαγή πηγής.",
    "decision_already_made": "Έχει ήδη καταχωριστεί απόφαση για το τιμολόγιο.",
    "idempotency_conflict": "Το κλειδί χρησιμοποιήθηκε ήδη για διαφορετικό αίτημα.",
    "override_note_required": "Απαιτείται σημείωση όταν αλλάζει το επιβεβαιωμένο ποσό.",
    "verification_required": "Απαιτείται ολοκληρωμένος έλεγχος πριν από την έγκριση.",
    "approval_required": "Απαιτείται έγκριση υπαλλήλου πριν από την πληρωμή.",
    "invalid_payment_amount": "Το ποσό υπερβαίνει το διαθέσιμο εγκεκριμένο υπόλοιπο.",
    "invalid_approval_amount": "Το ποσό έγκρισης πρέπει να είναι θετικό και εντός του τιμολογίου.",
    "financing_unavailable": "Η πραγματική εκτέλεση χρηματοδότησης δεν είναι διαθέσιμη.",
    "financing_not_found": "Η προσφορά χρηματοδότησης δεν βρέθηκε.",
    "financing_locked": "Η προσφορά δεν μπορεί πλέον να γίνει αποδεκτή.",
    "sensor_error": "Η πλατφόρμα αισθητήρων δεν είναι διαθέσιμη.",
    "upstream_error": "Η εξωτερική υπηρεσία δεν μπόρεσε να ολοκληρώσει το αίτημα.",
    "internal_error": "Παρουσιάστηκε εσωτερικό σφάλμα.",
}

RULE_TEXT = {
    "lamp_on_after_repair": (
        "A fresh post-repair reading confirms that the lamp is lit.",
        "Πρόσφατη μέτρηση μετά την επισκευή επιβεβαιώνει ότι το φωτιστικό είναι αναμμένο.",
    ),
    "lamp_off_after_repair": (
        "A fresh post-repair reading shows the lamp is dark; repair is not confirmed.",
        "Πρόσφατη μέτρηση μετά την επισκευή δείχνει σβηστό φωτιστικό· η επισκευή δεν επιβεβαιώνεται.",
    ),
    "stale_lamp": (
        "There is no fresh lamp-state reading.",
        "Δεν υπάρχει πρόσφατη μέτρηση κατάστασης φωτιστικού.",
    ),
    "post_repair_reading_missing": (
        "No lamp-state reading is available after the repair cutoff.",
        "Δεν υπάρχει μέτρηση φωτιστικού μετά το τέλος της επισκευής.",
    ),
    "stale_post_repair_reading": (
        "The post-repair reading was stale at snapshot capture.",
        "Η μέτρηση μετά την επισκευή ήταν παρωχημένη κατά τη λήψη του στιγμιότυπου.",
    ),
    "invalid_lamp_value": (
        "The lamp reading is invalid or contradictory.",
        "Η μέτρηση φωτιστικού είναι άκυρη ή αντιφατική.",
    ),
    "stale_bin": (
        "There is no fresh fill-level reading; an old pickup is not a connectivity heartbeat.",
        "Δεν υπάρχει πρόσφατη στάθμη κάδου· μια παλιά αποκομιδή δεν αποδεικνύει σύνδεση.",
    ),
    "invalid_bin_level": (
        "The latest fill level is invalid.",
        "Η τελευταία στάθμη κάδου είναι άκυρη.",
    ),
    "unfinished_period": (
        "The work period is unfinished or its end is not covered.",
        "Η περίοδος εργασιών δεν έχει ολοκληρωθεί ή δεν καλύπτεται το τέλος της.",
    ),
    "pickups_with_level_drop": (
        "Matching pickups with a decreasing fill level confirm the claimed quantity.",
        "Οι αντίστοιχες αποκομιδές με πτώση στάθμης επιβεβαιώνουν τη δηλωμένη ποσότητα.",
    ),
    "pickups_missing": (
        "Fresh fill-level data and complete history do not confirm the claimed pickups.",
        "Τα πρόσφατα δεδομένα στάθμης και το πλήρες ιστορικό δεν επιβεβαιώνουν τις αποκομιδές.",
    ),
    "incomplete_pickup": (
        "Pickup times and before/after levels are incomplete or inconsistent.",
        "Οι χρόνοι αποκομιδής και οι στάθμες πριν/μετά είναι ελλιπείς ή ασυνεπείς.",
    ),
    "unsupported_rule": (
        "No verification rule or SLA has been agreed for this device type.",
        "Δεν έχει συμφωνηθεί κανόνας ελέγχου ή SLA για αυτόν τον τύπο συσκευής.",
    ),
    "incomplete_history": (
        "Incomplete history cannot prove that work was not performed.",
        "Το ελλιπές ιστορικό δεν αποδεικνύει ότι οι εργασίες δεν εκτελέστηκαν.",
    ),
    "mapping_required": (
        "The invoice line needs an unambiguous device mapping.",
        "Η γραμμή τιμολογίου χρειάζεται σαφή αντιστοίχιση συσκευής.",
    ),
    "period_required": (
        "The invoice does not specify a work period.",
        "Το τιμολόγιο δεν ορίζει περίοδο εργασιών.",
    ),
    "duplicate_device": (
        "The same device appears on multiple lines; evidence cannot be counted twice.",
        "Η ίδια συσκευή εμφανίζεται σε πολλές γραμμές· τα δεδομένα δεν μετρώνται δύο φορές.",
    ),
    "unsupported_pricing": (
        "Unallocated taxes or discounts prevent verification of line amounts.",
        "Μη κατανεμημένοι φόροι ή εκπτώσεις εμποδίζουν την επιβεβαίωση ποσών.",
    ),
}


def reason_text(code, verdict):
    fallback = {
        "confirmed": (
            "The saved evidence confirms this line.",
            "Τα αποθηκευμένα δεδομένα επιβεβαιώνουν τη γραμμή.",
        ),
        "not_confirmed": (
            "The saved evidence does not confirm this line.",
            "Τα αποθηκευμένα δεδομένα δεν επιβεβαιώνουν τη γραμμή.",
        ),
        "no_data": (
            "There is insufficient reliable evidence for this line.",
            "Δεν υπάρχουν επαρκή αξιόπιστα δεδομένα για τη γραμμή.",
        ),
    }
    return RULE_TEXT.get(code, fallback.get(verdict, fallback["no_data"]))[language() == "el"]


def summary_text(amount, verified, counts, currency="EUR"):
    counts = counts or {}
    if language() == "el":
        return (
            f"Επιβεβαιώθηκαν {verified} από {amount} {currency}. Γραμμές: {counts.get('confirmed', 0)} επιβεβαιωμένες, "
            f"{counts.get('not_confirmed', 0)} μη επιβεβαιωμένες, {counts.get('no_data', 0)} με ανεπαρκή δεδομένα."
        )
    return (
        f"{verified} of {amount} {currency} verified. Lines: {counts.get('confirmed', 0)} confirmed, "
        f"{counts.get('not_confirmed', 0)} not confirmed, {counts.get('no_data', 0)} with insufficient data."
    )


def localize_payload(value):
    if not isinstance(value, dict):
        if isinstance(value, list):
            for item in value:
                localize_payload(item)
        return
    if "items" in value:
        for item in value["items"]:
            localize_payload(item)
    report = value.get("report")
    if isinstance(report, dict):
        for line in report.get("lines", []):
            line["reason"] = reason_text(line.get("rule_code"), line.get("verdict"))
    if isinstance(value.get("error"), str) and value["error"] and language() == "el":
        value["error"] = (
            "Η έκβαση της ενέργειας είναι άγνωστη· απαιτείται συμφωνία."
            if value.get("status") == "unknown"
            else "Η ενέργεια δεν ολοκληρώθηκε. Ελέγξτε την κατάσταση πριν επαναλάβετε την ενέργεια."
        )
    if "work_description" in value:
        labels = {
            "lighting": ("Lighting maintenance", "Συντήρηση φωτισμού"),
            "waste_collection": ("Waste collection", "Αποκομιδή απορριμμάτων"),
            "other": ("Other invoiced work", "Άλλες τιμολογημένες εργασίες"),
        }
        value["work_description"] = "; ".join(
            labels.get(k, labels["other"])[language() == "el"]
            for k in value.get("work_types", ["other"])
        )
    if "external_id" in value and "verified_amount" in value:
        analysis = value.get("analysis") or {}
        report = analysis.get("report") or {}
        if (
            value.get("summary")
            and value.get("verified_amount") is not None
            and value.get("summary_source") is None
        ):
            value["summary"] = analysis.get("summary") or summary_text(
                value["amount"],
                value["verified_amount"],
                report.get("counts", value.get("line_counts")),
                value["currency"],
            )
            value["summary_language"] = language()
            value["summary_source"] = analysis.get("summary_source") or "rules"
        rules = {x["line_id"]: x.get("rule_code") for x in report.get("lines", [])}
        for line in value.get("lines", []):
            verdict = line.get("verification")
            if verdict:
                verdict["reason"] = reason_text(rules.get(line["id"]), verdict["verdict"])
        if value.get("analysis"):
            localize_payload(value["analysis"])
        if value.get("verification"):
            localize_payload(value["verification"])
    if isinstance(value.get("result"), dict) and "evidence" in value:
        result = value["result"]
        counts = Counter(x["verdict"] for x in result.get("lines", []))
        for item in result.get("lines", []):
            item["reason"] = reason_text(None, item["verdict"])
        result["summary"] = (
            f"Confirmed lines: {counts['confirmed']}; not confirmed: {counts['not_confirmed']}; no data: {counts['no_data']}."
            if language() == "en"
            else f"Επιβεβαιωμένες γραμμές: {counts['confirmed']}· μη επιβεβαιωμένες: {counts['not_confirmed']}· χωρίς δεδομένα: {counts['no_data']}."
        )


class LocaleMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        token = LANGUAGE.set(
            choose_language(headers.get(b"accept-language", b"en").decode("latin1"))
        )
        start, chunks = None, []

        async def localized_send(message):
            nonlocal start
            if message["type"] == "http.response.start":
                start = message
            elif message["type"] == "http.response.body":
                chunks.append(message.get("body", b""))
                if message.get("more_body"):
                    return
                body = b"".join(chunks)
                response_headers = dict(start.get("headers", []))
                if b"application/json" in response_headers.get(b"content-type", b""):
                    payload = json.loads(body)
                    if start["status"] >= 400 and isinstance(payload, dict):
                        if "error" not in payload:
                            payload = {
                                "error": {
                                    "code": {404: "not_found", 405: "method_not_allowed"}.get(
                                        start["status"], "http_error"
                                    ),
                                    "message": str(payload.get("detail", "Request failed")),
                                }
                            }
                        error = payload.get("error")
                        if language() == "el" and isinstance(error, dict):
                            error["message"] = ERROR_EL.get(
                                error.get("code"),
                                "Η ενέργεια δεν μπορεί να ολοκληρωθεί. Κωδικός: "
                                + str(error.get("code")),
                            )
                            for detail in error.get("details") or []:
                                detail["message"] = "Μη έγκυρη ή ελλιπής τιμή πεδίου."
                    elif not scope.get("path", "").endswith("/source"):
                        localize_payload(payload)
                    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
                response_headers[b"content-language"] = language().encode()
                vary = response_headers.get(b"vary", b"")
                response_headers[b"vary"] = b", ".join(filter(None, [vary, b"Accept-Language"]))
                if scope.get("path", "").startswith("/api/") and not scope.get(
                    "path", ""
                ).startswith("/api/public/"):
                    response_headers[b"cache-control"] = b"no-store"
                response_headers[b"content-length"] = str(len(body)).encode()
                start["headers"] = list(response_headers.items())
                await send(start)
                await send({"type": "http.response.body", "body": body})

        try:
            await self.app(scope, receive, localized_send)
        finally:
            LANGUAGE.reset(token)
