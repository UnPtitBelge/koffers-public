// Without this script the questionnaire is one long page that works. With it: one step at a time and errors in place.
(() => {
  const form = document.getElementById("beta"), steps = [...form.querySelectorAll(".step")];
  const send = form.querySelector("[type=submit]"), back = document.getElementById("back"), status = form.querySelector(".status");
  const fields = question => [...question.querySelectorAll("input, textarea")];
  let current = 0;
  form.noValidate = true;

  function refresh() {
    for (const question of form.querySelectorAll("[data-when]")) {
      question.hidden = !question.dataset.is.split("|").includes(new FormData(form).get(question.dataset.when));
      for (const field of fields(question)) field.disabled = question.hidden;
    }
    for (const question of form.querySelectorAll("[data-max]")) {
      const full = fields(question).filter(f => f.checked).length >= Number(question.dataset.max);
      for (const field of fields(question)) field.disabled = full && !field.checked;
    }
  }

  function problem(question) {
    const [field] = fields(question), optional = "optional" in question.dataset;
    if (question.hidden) return "";
    if (["radio", "checkbox"].includes(field.type)) return optional || fields(question).some(f => f.checked) ? "" : "Choisis une réponse.";
    if (field.validity.badInput || field.type === "number" && !field.validity.valid) return "Indique un montant entre 0 et " + field.max + ".";
    if (!field.value.trim()) return optional ? "" : "Réponds à cette question.";
    return field.validity.valid ? "" : "Vérifie cette adresse e-mail.";
  }

  function check(question) {
    const text = problem(question);
    question.querySelector(".error").textContent = text;
    for (const field of fields(question)) field.setAttribute("aria-invalid", Boolean(text));
    return !text;
  }

  function show(step) {
    current = step;
    steps.forEach((element, i) => { element.hidden = i !== step; });
    document.body.dataset.step = step;
    document.querySelector(".survey-intro").hidden = step > 0;
    back.hidden = step === 0;
    send.textContent = step < steps.length - 1 ? "Continuer" : "Envoyer mes réponses";
    status.textContent = "";
  }

  function move(step) {
    show(step);
    steps[step].querySelector("h2").focus({ preventScroll: true });
    scrollTo(0, 0);
  }

  form.addEventListener("change", event => {
    refresh();
    // Clear an error as soon as it is fixed, without announcing new ones while typing.
    const question = event.target.closest(".q");
    if (question?.querySelector(".error").textContent) check(question);
  });
  back.addEventListener("click", () => move(current - 1));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const wrong = [...steps[current].querySelectorAll(".q")].filter(question => !check(question));
    if (wrong.length) {
      fields(wrong[0])[0].focus({ preventScroll: true });
      return wrong[0].scrollIntoView({ block: "center" });
    }
    if (current < steps.length - 1) return move(current + 1);
    send.disabled = true;
    status.textContent = "";
    try {
      const response = await fetch(form.action, { method: "POST", body: new URLSearchParams(new FormData(form)) });
      if (response.ok) return location.assign("/merci");
      status.textContent = await response.text();
    } catch {
      status.textContent = "La connexion a échoué. Tes réponses sont toujours là : réessaie.";
    }
    send.disabled = false;
  });

  refresh();
  show(0);
})();
