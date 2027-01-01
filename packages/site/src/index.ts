import { constantIntervals, type Amounts, type Law } from "@mark1russell7/capacity";
import { byId, copyText, followHash, setupTheme } from "@mark1russell7/site-pages/chrome";
import "@mark1russell7/site-pages/scroll-cue.css";
import { curveChart, historyChart, scrolled, stackChart, stepChart, type StepChart } from "./chart.ts";
import { CELL_STATES, coverage, cpuIdOf, cpuModels, cpuName, dispatchText, familyOf, goalCells, kneeRuleOf, nextItem, tally, type Cell, type SubjectMatrix } from "./coverage.ts";
import { amountText, curveOf, significant as amount, unitWords } from "./curves.ts";
import { changesView } from "./changes-view.ts";
import { CHANGES_FILES, COMPOSITIONS, LAWS, PARTS_FILES, PLANS, REACHES, loadLaw, loadLaws } from "./data.ts";
import { historyOf } from "./history.ts";
import { partCards, type PartChart } from "./parts-view.ts";
import { reachRows } from "./reach.ts";
import {
  DEFAULT_SETTING,
  LIMIT_NAMES,
  SETTING_CHOICES,
  STATE_CHOICES,
  SUBJECT_NAMES,
  RATE_LOAD,
  pointSentences,
  positionOf,
  scaleSubjects,
  LEVEL_NAMES,
  sliderLoadOf,
  sliderOf,
  stepsOfSlider,
  valueAt,
  type InstanceSetting,
  type Load,
  type Slider,
} from "./scale.ts";
import { lawIdsOf, stackBaseOf, stackOf } from "./stack.ts";

const ROADMAP = "https://github.com/metrograph-labs/capacity/blob/main/docs/ROADMAP.md";
const STATE_TEXT = { law: "A law with its interval", measured: "Measured in CI, no law yet", waits: "Waits for its Lab runs, no law yet", none: "Not measured" } as const;
const STATE_MARK = { law: "●", measured: "◐", waits: "◌", none: "·" } as const;

setupTheme(byId<HTMLButtonElement>("theme"), "theme");

const copy = byId<HTMLButtonElement>("copy");
copy.addEventListener("click", () => {
  void copyText(copy, byId("install").textContent ?? "");
});

/** This function makes an element with a class and a text. */
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  if (className !== "") element.className = className;
  if (text !== "") element.textContent = text;
  return element;
};

const percentText = (value: number): string => (value === 0 || value >= 10 ? Math.round(value).toString() : value.toFixed(1));

const models = cpuModels(LAWS);
const select = byId<HTMLSelectElement>("cpu");
for (const model of models) select.append(new Option(cpuName(model), model));
if (models.length === 0) byId("cpu-label").hidden = true;

interface Selection {
  readonly subject: string;
  readonly row: string;
  readonly family: string;
}

/** This function reads the selected cell from the text of the hash of the address, for example `node.rate.cpu`. */
const selectionOf = (hash: string): Selection | undefined => {
  const [subject, row, family, ...rest] = hash.split(".");
  return subject && row && family && rest.length === 0 ? { subject, row, family } : undefined;
};

let selected: Selection | undefined;

/** This function shows the counts of the goal and the bar of each subject. */
const showDone = (matrices: readonly SubjectMatrix[]): void => {
  const all = tally(goalCells(matrices));
  byId("percent").textContent = percentText(all.percent);
  byId("done-text").textContent =
    `${all.law} of the ${all.cells} cells of the goal have a law. ${all.measured} have measures with no law, ${all.waits} wait for their Lab runs, and ${all.none} have no measure.`;
  const bars = byId("bars");
  bars.replaceChildren(
    ...matrices.filter((matrix) => goalCells([matrix]).length > 0).map((matrix) => {
      const counts = tally(goalCells([matrix]));
      const item = make("li");
      const head = make("div", "bar-head");
      head.append(make("span", "bar-name", matrix.subject.title), make("span", "bar-count", `${counts.law} laws, ${counts.measured} measured, ${counts.waits} waiting, of ${counts.cells}`));
      const bar = make("div", "bar");
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", `${matrix.subject.title}: ${counts.law} cells with a law, ${counts.measured} measured with no law, ${counts.waits} that wait for runs, ${counts.none} not measured.`);
      for (const state of CELL_STATES) {
        const part = make("span", `part ${state}`);
        part.style.flexGrow = String(counts[state]);
        bar.append(part);
      }
      item.append(head, bar);
      return item;
    }),
  );
};

/** This function gives the history of a law: one chart for the value of the law and one for each constant, over the runs. */
const historyBox = (law: Law, title: string): HTMLElement => {
  const box = make("div", "history-box");
  box.append(make("h5", "", "The history of the law"));
  const lines = historyOf(law);
  if (typeof lines === "string") {
    box.append(make("p", "quiet", lines));
    return box;
  }
  box.append(make("p", "quiet", "Each dot is a fit of the form of the law to the points of one run. The band is the interval of the law. A vertical line marks a change of a condition, for example of Node. The axis does not start at 0."));
  const charts = make("div", "history-charts");
  charts.append(...lines.map((line) => historyChart(line, title)));
  box.append(charts);
  return box;
};

/** This function shows the details of a law: its curve and knee, its form and the interval of each constant. It also shows the runs and the history. */
const lawDetails = (entry: (typeof LAWS)[number]): HTMLElement => {
  const box = make("div", "law-box");
  box.append(make("h4", "", entry.title));
  const facts = make("p", "facts", `The measure ${entry.measure}, in ${entry.unit}. The law file loads.`);
  box.append(facts);
  void loadLaw(entry).then(
    (law: Law) => {
      const variable = law.variables.map((each) => `${each.id} from ${amount(each.min)} to ${amount(each.max)} ${unitWords(each.unit)}`).join(", ");
      const node = law.conditions["node"];
      facts.textContent = `The measure ${law.measure.id}, in ${law.measure.unit}. The form ${law.form.id}, over ${variable}.${typeof node === "string" ? ` The Node of the subject is ${node}.` : ""}`;
      const curve = curveOf(law, kneeRuleOf(entry, PLANS));
      box.append(typeof curve === "string" ? make("p", "quiet", curve) : curveChart(curve, entry.title));
      const intervals = constantIntervals(law);
      if (intervals.tag === "ok") {
        const table = make("table", "constants");
        const level = Math.round((intervals.value[0]?.level ?? 0.95) * 100);
        const caption = make("caption", "", `Each constant, with its ${level} % interval from ${law.replicates.length} bootstrap fits`);
        table.append(caption);
        if (intervals.value.some((each) => each.id === "knee")) {
          caption.append(". The constant knee is the bend of the form, not the knee of the rule of the lab in the chart");
        }
        for (const each of intervals.value) {
          const row = make("tr");
          row.append(make("th", "", each.id), make("td", "", amount(each.value)), make("td", "quiet", `${amount(each.interval.low)} to ${amount(each.interval.high)}`));
          table.append(row);
        }
        box.append(scrolled(table));
      } else {
        box.append(make("p", "quiet", `The law has no interval: ${intervals.error.message}`));
      }
      const runs = make("p", "runs", "The runs: ");
      law.evidence.runs.forEach((run, index) => {
        if (index > 0) runs.append(", ");
        const link = make("a", "", run.date.slice(0, 10));
        link.href = run.url;
        runs.append(link);
      });
      runs.append(`. The noise floor of the measure is ${amountText(law.noise.floor, law.measure.unit)}: a smaller change is not a result.`);
      box.append(runs, historyBox(law, entry.title));
    },
    (error: unknown) => {
      facts.textContent = `The law file did not load: ${String(error)}`;
    },
  );
  return box;
};

/**
 * This function tells that the plans of a cell wait for their Lab runs, with the command that starts them. It also tells each prediction
 * of a knee in the family of the cell. A prediction is not a law.
 */
const waitBox = (cell: Cell): readonly HTMLElement[] => {
  const names = cell.waiting.map((each) => each.id).join(", ");
  const parts: HTMLElement[] = [make("p", "", `No law: the catalog has no law of ${names} on this CPU model. The plan waits for a Lab run with sufficient jobs on this model.`)];
  const id = cpuIdOf(LAWS, select.value);
  if (id !== undefined) parts.push(make("p", "quiet", "This command starts the runs:"), make("code", "dispatch", dispatchText(cell.waiting, id)));
  for (const plan of cell.waiting) {
    for (const [measure, { low, high, unit, why }] of Object.entries(plan.predictions)) {
      if (familyOf(measure) === cell.family) parts.push(make("p", "", `The prediction for ${measure}, from before the first run: a knee from ${amountText(low, unit)} to ${amountText(high, unit)}. ${why}`));
    }
  }
  return parts;
};

/** This function gives the details of a cell: its laws, or the plans that measure it, and its next item. */
const cellDetails = (matrix: SubjectMatrix, cell: Cell): HTMLElement => {
  const row = matrix.rows.find((each) => each.id === cell.row)!;
  const family = matrix.families.find((each) => each.id === cell.family)!;
  const box = make("div", "detail");
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", `${matrix.subject.title}, ${row.id}, ${family.title}`);
  box.append(make("h3", "", `${family.title} over ${row.id}`), make("p", `state ${cell.state}`, `${STATE_MARK[cell.state]} ${STATE_TEXT[cell.state]}`));
  box.append(make("p", "quiet", `${row.title}. ${matrix.subject.note}`));
  if (cell.state === "law") {
    for (const law of cell.laws) box.append(lawDetails(law));
  } else if (cell.state === "measured") {
    const ran = cell.plans.filter((each) => !cell.waiting.includes(each));
    box.append(make("p", "", `The Lab runs of ${ran.map((each) => each.id).join(", ")} recorded this measure. No law of it is fitted yet.`));
  } else if (cell.state === "waits") {
    box.append(...waitBox(cell));
  } else {
    box.append(make("p", "", "No plan of the lab measures this cell yet."));
  }
  const next = nextItem(cell);
  const item = make("p", "next");
  const link = make("a", "", next.id === undefined ? next.title : `${next.id}: ${next.title}`);
  link.href = ROADMAP;
  item.append(cell.state === "law" ? "The item of this law: " : "The item that gives its law: ", link);
  box.append(item);
  return box;
};

/** This function shows the matrix of each subject, and the details of the selected cell under its matrix. */
const showMatrices = (matrices: readonly SubjectMatrix[]): void => {
  const root = byId("matrices");
  root.replaceChildren(
    ...matrices.map((matrix) => {
      const section = make("section", "subject");
      const counts = tally(goalCells([matrix]));
      section.append(make("h3", "", matrix.subject.title), make("p", "quiet", counts.cells === 0 ? matrix.subject.note : `${matrix.subject.note} ${counts.law} of ${counts.cells} cells of the goal have a law.`));
      const table = make("table", "matrix");
      const head = make("tr");
      head.append(make("th", "corner", "Variable"));
      for (const family of matrix.families) {
        const cell = make("th", "", family.short);
        cell.title = family.title;
        cell.scope = "col";
        head.append(cell);
      }
      const thead = make("thead");
      thead.append(head);
      const tbody = make("tbody");
      matrix.rows.forEach((row, index) => {
        const line = make("tr");
        const name = make("th", "", row.id);
        name.title = row.title;
        name.scope = "row";
        line.append(name);
        for (const cell of matrix.cells[index]!) {
          const td = make("td");
          const button = make("button", `cell ${cell.state}${cell.goal ? "" : " extra"}`, STATE_MARK[cell.state]);
          button.type = "button";
          const family = matrix.families.find((each) => each.id === cell.family)!;
          button.setAttribute("aria-label", `${family.title} over ${row.id}: ${STATE_TEXT[cell.state]}`);
          const on = selected?.subject === cell.subject && selected.row === cell.row && selected.family === cell.family;
          button.setAttribute("aria-pressed", String(on));
          button.addEventListener("click", () => {
            selected = on ? undefined : { subject: cell.subject, row: cell.row, family: cell.family };
            history.replaceState(null, "", selected === undefined ? location.pathname + location.search : `#${selected.subject}.${selected.row}.${selected.family}`);
            render();
            if (!on) document.querySelector<HTMLElement>(".detail")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
          });
          td.append(button);
          line.append(td);
        }
        tbody.append(line);
      });
      table.append(thead, tbody);
      section.append(scrolled(table));
      const chosen = matrix.cells.flat().find((each) => each.subject === selected?.subject && each.row === selected.row && each.family === selected.family);
      if (chosen !== undefined) section.append(cellDetails(matrix, chosen));
      return section;
    }),
  );
};

/** This function starts `load` one time, when the element comes within 400 pixels of the screen. */
const whenNear = (element: HTMLElement, load: () => void): void => {
  new IntersectionObserver(
    (entries, observer) => {
      if (!entries.some((each) => each.isIntersecting)) return;
      observer.disconnect();
      load();
    },
    { rootMargin: "400px" },
  ).observe(element);
};

const stacks = byId<HTMLDivElement>("stacks");

/** These titles name the measure of a composition. The axis of the chart gives the unit. */
const STACK_TITLES: Readonly<Record<string, string>> = { cpu: "CPU", memory: "The highest memory" };

/** These compositions have a base layer: the runner on bare Node. Each one is on the CPU model of its laws. */
const LAYERED = COMPOSITIONS.flatMap((composition) => {
  if (stackBaseOf(composition, COMPOSITIONS) === undefined) return [];
  const ids = lawIdsOf(composition, COMPOSITIONS);
  const cpus = new Set(LAWS.filter((law) => ids.includes(law.id)).map((law) => law.cpu));
  return cpus.size === 1 ? [{ composition, ids, cpu: [...cpus][0]! }] : [];
});

/** This function shows the stack of each composition with a base layer on a CPU model. It loads the law files of the charts. */
const showStacks = async (cpu: string): Promise<void> => {
  const chosen = LAYERED.filter((each) => each.cpu === cpu);
  if (chosen.length === 0) {
    stacks.replaceChildren(make("p", "quiet", `No composition of the service runner is on the ${cpuName(cpu)} yet.`));
    return;
  }
  const laws = await loadLaws([...new Set(chosen.flatMap((each) => each.ids))]);
  if (select.value !== cpu) return;
  stacks.replaceChildren(
    ...chosen.map(({ composition }) => {
      const stack = stackOf(composition, { laws, compositions: COMPOSITIONS });
      const title = STACK_TITLES[composition.measure.id] ?? composition.measure.id;
      if (typeof stack === "string") {
        const box = make("div", "stack");
        box.append(make("h3", "", title), make("p", "quiet", stack));
        return box;
      }
      const chart = stackChart(stack, composition.title);
      chart.prepend(make("h3", "", title));
      return chart;
    }),
  );
};

// The charts load about 0.4 MB of law files. They load when their section comes near the screen, not before.
let stacksSeen = false;
const loadStacks = (): void => {
  if (!stacksSeen) return;
  showStacks(select.value).catch((error: unknown) => {
    stacks.replaceChildren(make("p", "quiet", `The law files of the charts did not load: ${String(error)}`));
  });
};
whenNear(stacks, () => {
  stacksSeen = true;
  loadStacks();
});

const partsBox = byId<HTMLDivElement>("parts");

/** This function gives the chart of a part. A law loads its file, and the chart then takes the place of the text. */
const partFigure = (chart: PartChart): HTMLElement => {
  const box = make("div", "part-chart");
  box.append(make("h4", "", chart.title));
  if (chart.kind === "curve") {
    box.append(curveChart(chart.curve, chart.title));
    return box;
  }
  const wait = make("p", "quiet", "The law file loads.");
  box.append(wait);
  loadLaw(chart.law).then(
    (law) => {
      const curve = curveOf(law, undefined);
      wait.replaceWith(typeof curve === "string" ? make("p", "quiet", curve) : curveChart({ ...curve, noKnee: chart.caption }, chart.law.title));
    },
    (error: unknown) => {
      wait.textContent = `The law file did not load: ${String(error)}`;
    },
  );
  return box;
};

/** This function shows the card of each part of the runner and of their sum on a CPU model. A card with no run has only its text. */
const showParts = (cpu: string): void => {
  partsBox.replaceChildren(
    ...partCards(PARTS_FILES, LAWS, cpu).map(({ title, text, charts }) => {
      const card = make("article", "stack part-card");
      card.append(make("h3", "", title), make("p", charts.length === 0 ? "quiet" : "", text), ...charts.map(partFigure));
      return card;
    }),
  );
};

// The laws of the parts load when their section comes near the screen, not before.
let partsSeen = false;
const loadParts = (): void => {
  if (partsSeen) showParts(select.value);
};
whenNear(partsBox, () => {
  partsSeen = true;
  loadParts();
});

const scaleBox = byId<HTMLDivElement>("scale");
const scaleSubject = byId<HTMLSelectElement>("scale-subject");
// A subject with one load has no choice of the level, thus its box is hidden.
const scaleLevel = byId<HTMLSelectElement>("scale-level");
const scaleLevelBox = byId<HTMLLabelElement>("scale-level-box");
const scaleRate = byId<HTMLInputElement>("scale-rate");
const scaleRateText = byId<HTMLOutputElement>("scale-rate-text");
const scaleEnds = [byId<HTMLSpanElement>("scale-low"), byId<HTMLSpanElement>("scale-high")] as const;
const SETTING_SELECTS = {
  cores: byId<HTMLSelectElement>("scale-cores"),
  memory: byId<HTMLSelectElement>("scale-memory"),
  headroom: byId<HTMLSelectElement>("scale-headroom"),
} as const;
const SETTING_TEXT = {
  cores: (value: number) => `${value} ${value === 1 ? "core" : "cores"}`,
  memory: (value: number) => (value >= 1024 ? `${value / 1024} GiB` : `${value} MiB`),
  headroom: (value: number) => `${Math.round(value * 100)} %`,
} as const;
for (const key of ["cores", "memory", "headroom"] as const) {
  for (const value of SETTING_CHOICES[key]) SETTING_SELECTS[key].append(new Option(SETTING_TEXT[key](value), String(value), false, value === DEFAULT_SETTING[key]));
}

// The states of an instance: the levels that the slider does not divide. A subject with no law of a state hides its choice.
const STATE_SELECTS = { log: byId<HTMLSelectElement>("scale-log"), incidents: byId<HTMLSelectElement>("scale-incidents") } as const;
const STATE_BOXES = { log: byId<HTMLLabelElement>("scale-log-box"), incidents: byId<HTMLLabelElement>("scale-incidents-box") } as const;
const STATE_IDS = ["log", "incidents"] as const;
for (const id of STATE_IDS) {
  const { unit, values } = STATE_CHOICES[id]!;
  for (const value of values) STATE_SELECTS[id].append(new Option(amountText(value, unit), String(value)));
}
/** This function gives the state that the reader set, for the states of a subject. The base of the ladders gives no amount. */
const heldOf = (states: readonly string[]): Amounts =>
  Object.fromEntries(
    STATE_IDS.filter((id) => states.includes(id) && STATE_SELECTS[id].selectedIndex > 0).map((id) => [id, { value: Number(STATE_SELECTS[id].value), unit: STATE_CHOICES[id]!.unit }]),
  );

// The slider moves the load of the shown subject: requests each second for Node, and the selected level for alerts.
let sliderLoad: Load = RATE_LOAD;
/** This function puts the slider at the start of a load. */
const startSlider = (load: Load): void => {
  sliderLoad = load;
  scaleEnds[0].textContent = amountText(load.min, load.unit);
  scaleEnds[1].textContent = amountText(load.max, load.unit);
  scaleRate.value = String(Math.round(positionOf(load, load.start) * 1000));
};
startSlider(RATE_LOAD);

/** This function gives the load of the slider, at two significant digits, thus the text and the count agree. */
const sliderValue = (): number => Number(valueAt(sliderLoad, Number(scaleRate.value) / 1000).toPrecision(2));

const settingOf = (): InstanceSetting => ({
  cores: Number(SETTING_SELECTS.cores.value),
  memory: Number(SETTING_SELECTS.memory.value),
  headroom: Number(SETTING_SELECTS.headroom.value),
});

// A ladder takes most of a second to build. The page keeps each one, thus a setting that comes back is at once ready.
// Each one keeps its load, thus a text keeps the unit of its subject at the ends of the slider.
const sliders = new Map<string, { readonly slider: Slider | string; readonly load: Load | undefined }>();
let shown: { readonly slider: Slider; readonly unlimited: readonly string[]; readonly chart: StepChart; readonly result: HTMLElement } | undefined;

/** This function shows the scale rule at the load of the slider: the count, the fill of each limit and the sentences. */
const showPoint = (): void => {
  const value = sliderValue();
  scaleRateText.textContent = amountText(value, sliderLoad.unit);
  if (shown === undefined) return;
  const { slider, unlimited, chart, result } = shown;
  const point = slider.at(value);
  if (typeof point === "string") {
    result.replaceChildren(make("p", "quiet", point));
    return;
  }
  const most = slider.ladder.most;
  chart.mark(value, point.count.value);
  const count = make("div", "scale-count");
  const { low, high } = point.count.interval;
  count.append(
    make("span", "scale-number", point.count.value === null ? `> ${most}` : String(point.count.value)),
    make("span", "scale-unit", point.count.value === 1 ? "instance" : "instances"),
    make("span", "quiet", `interval ${low ?? `> ${most}`} to ${high ?? `> ${most}`}`),
  );
  const meters = make("ul", "scale-meters");
  meters.setAttribute("aria-label", "The use of each resource of one instance, as a share of the part that the headroom leaves");
  for (const fill of point.fills) {
    const item = make("li", fill.limit === point.binding ? "scale-meter binding" : "scale-meter");
    const name = LIMIT_NAMES[fill.limit] ?? fill.limit;
    const percent = fill.use === null ? null : Math.round(fill.use * 100);
    const head = make("div", "bar-head");
    head.append(make("span", "bar-name", fill.limit === point.binding ? `${name}, sets the count` : name), make("span", "bar-count", percent === null ? "more than the search" : `${percent} %`));
    const track = make("div", "scale-track");
    const bar = make("span", `scale-fill scale-${fill.limit}`);
    bar.style.width = `${Math.min(100, percent ?? 100)}%`;
    track.append(bar);
    track.setAttribute("role", "meter");
    track.setAttribute("aria-label", name);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(Math.min(100, percent ?? 100)));
    item.append(head, track);
    meters.append(item);
  }
  const caption = make("p", "quiet scale-caption", "Each bar is the use of a resource of one instance, as a share of the part that the headroom leaves.");
  const sentences = make("div", "scale-sentences");
  sentences.id = "scale-sentences";
  sentences.append(...pointSentences(point, slider, most, unlimited).map((each) => make("p", "", each)));
  const tiles = make("div", "scale-tiles");
  const fills = make("div", "scale-fills");
  fills.append(meters, caption);
  tiles.append(count, fills);
  result.replaceChildren(tiles, sentences);
  if (point.forecast) result.classList.add("past");
  else result.classList.remove("past");
};

/** This function puts some choices in a select. It keeps the selected value when the choices have it. If not, it selects `first`. */
const showChoices = (control: HTMLSelectElement, ids: readonly string[], names: Readonly<Record<string, string>>, first: string): void => {
  if (control.options.length === ids.length && [...control.options].every((option, index) => option.value === ids[index])) return;
  const keep = control.value;
  control.replaceChildren(...ids.map((id) => new Option(names[id] ?? id, id)));
  control.value = ids.includes(keep) ? keep : first;
};

/** This function shows the slider of the selected subject, level and instance on a CPU model. It loads the law files of the subject. */
const showScale = async (cpu: string): Promise<void> => {
  const subjects = scaleSubjects(COMPOSITIONS, LAWS, cpu);
  if (subjects.length === 0) {
    shown = undefined;
    scaleBox.replaceChildren(make("p", "quiet", `No composition of a resource is on the ${cpuName(cpu)} yet.`));
    return;
  }
  const names = subjects.map((each) => each.subject);
  showChoices(scaleSubject, names, SUBJECT_NAMES, names.find((each) => each === "node-http-service") ?? names[0]!);
  const subject = subjects.find((each) => each.subject === scaleSubject.value)!;
  showChoices(scaleLevel, subject.levels, LEVEL_NAMES, subject.levels[0]!);
  scaleLevelBox.hidden = subject.levels.length < 2;
  const level = scaleLevel.value;
  for (const id of STATE_IDS) STATE_BOXES[id].hidden = !subject.states.includes(id);
  const setting = settingOf();
  const held = heldOf(subject.states);
  const key = JSON.stringify([cpu, subject.subject, level, setting, held]);
  let entry = sliders.get(key);
  if (entry === undefined) {
    const laws = await loadLaws(subject.laws);
    scaleBox.setAttribute("aria-busy", "true");
    // The page paints its old state before the search, thus the controls do not freeze with no sign.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const catalog = { laws, compositions: COMPOSITIONS };
    const load = sliderLoadOf(subject.compositions, setting, catalog, level, held);
    entry = { slider: sliderOf(subject.compositions, setting, catalog, level, held), load: typeof load === "string" ? undefined : load };
    sliders.set(key, entry);
    scaleBox.removeAttribute("aria-busy");
  }
  if (key !== JSON.stringify([select.value, scaleSubject.value, scaleLevel.value, settingOf(), heldOf(subject.states)])) return;
  const { slider, load } = entry;
  if (load !== undefined && load.id !== sliderLoad.id) startSlider(load);
  if (typeof slider === "string") {
    shown = undefined;
    scaleBox.replaceChildren(make("p", "quiet", slider));
    showPoint();
    return;
  }
  const title = `${SUBJECT_NAMES[subject.subject] ?? subject.subject}, ${SETTING_TEXT.cores(setting.cores)} and ${SETTING_TEXT.memory(setting.memory)} for each instance`;
  const chart = stepChart(stepsOfSlider(slider), slider.load, slider.measured, slider.ladder.most, title);
  const result = make("div", "scale-result");
  result.setAttribute("aria-live", "polite");
  shown = { slider, unlimited: subject.unlimited, chart, result };
  scaleBox.replaceChildren(result, chart.figure);
  showPoint();
};

// The slider loads about 0.3 MB of law files. They load when its section comes near the screen, not before.
let scaleSeen = false;
const loadScale = (): void => {
  if (!scaleSeen) return;
  showScale(select.value).catch((error: unknown) => {
    scaleBox.replaceChildren(make("p", "quiet", `The slider did not load: ${String(error)}`));
  });
};
whenNear(scaleBox, () => {
  scaleSeen = true;
  loadScale();
});
scaleRate.addEventListener("input", showPoint);
for (const control of [scaleSubject, scaleLevel, ...Object.values(STATE_SELECTS), ...Object.values(SETTING_SELECTS)]) control.addEventListener("change", loadScale);
showPoint();

const REACH_TEXT = { measured: "In the range of the runs", forecast: "A forecast" } as const;

/** This function shows the reach files on a CPU model: a table for each file, and a row for each question. */
const showReaches = (cpu: string): void => {
  byId("reaches").replaceChildren(
    ...REACHES.map((file) => {
      const table = make("table", "constants reach");
      table.append(make("caption", "", file.title));
      const head = make("tr");
      for (const title of ["Question", "Limit", "Answer"]) {
        const cell = make("th", "", title);
        cell.scope = "col";
        head.append(cell);
      }
      table.append(head);
      for (const each of reachRows(file, cpu)) {
        const row = make("tr");
        const question = make("th", "", each.title);
        question.scope = "row";
        const answer = make("td", `reach-${each.state}`);
        answer.append(make("strong", "", each.reach));
        if (each.state !== "none") answer.append(make("span", "reach-state", REACH_TEXT[each.state]), make("span", "quiet", each.note));
        row.append(question, make("td", "", each.limit), answer);
        table.append(row);
      }
      return scrolled(table);
    }),
  );
};

/** This function shows the changes of the laws on a CPU model. It gives some sentences, and a table of the laws with a comparison. */
const showChanges = (cpu: string): void => {
  const { sentences, rows } = changesView(CHANGES_FILES, cpu);
  const text = make("p", "", sentences.join(" "));
  if (rows.length === 0) return byId("changes").replaceChildren(text);
  const table = make("table", "constants changes");
  table.append(make("caption", "", "The change of each cost, with its interval at 95 %"));
  const head = make("tr");
  for (const title of ["Law", "Change", "At the low load", "At the middle", "At the high load", "Packages"]) {
    const cell = make("th", "", title);
    cell.scope = "col";
    head.append(cell);
  }
  table.append(head);
  for (const each of rows) {
    const row = make("tr");
    const law = make("th", "", each.title);
    law.scope = "row";
    if (each.note !== "") law.append(make("span", "quiet", each.note));
    const points = [0, 1, 2].map((place) => make("td", "", each.points[place] ?? "–"));
    row.append(law, make("td", `change-${each.state}`, each.word), ...points, make("td", "quiet", each.packages));
    table.append(row);
  }
  byId("changes").replaceChildren(text, scrolled(table));
};

/** This function shows the page for the selected CPU model. */
const render = (): void => {
  const matrices = coverage(LAWS, PLANS, select.value);
  showDone(matrices);
  showMatrices(matrices);
  showReaches(select.value);
  showChanges(select.value);
  loadStacks();
  loadParts();
  loadScale();
};

select.addEventListener("change", () => {
  selected = undefined;
  render();
});
render();
// A link to a cell in the open page changes only the hash, thus the page follows each change.
followHash((hash) => {
  selected = selectionOf(hash);
  showMatrices(coverage(LAWS, PLANS, select.value));
  if (selected !== undefined) document.querySelector<HTMLElement>(".detail")?.scrollIntoView({ block: "center" });
});
