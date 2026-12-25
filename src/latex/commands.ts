/**
 * Completion data. Every entry renders with the MathJax build of Obsidian 1.16.
 * Templates use CodeMirror snippet fields: ${} or ${name}.
 */
export interface LatexCommand {
	/** Name including the backslash. */
	name: string;
	/** Inserted text, if it differs from the name. */
	template?: string;
	/** Rendered in the completion list. */
	preview: string;
	category: string;
	/** Further words that find the entry. */
	keywords?: string;
}

const list: LatexCommand[] = [];

function symbols(category: string, entries: string): void {
	for (const entry of entries.trim().split(/\s*\n\s*|\s*,\s*/)) {
		const [name, ...keywords] = entry.split(/\s+/);
		list.push({ name: "\\" + name, preview: "\\" + name, category, keywords: keywords.join(" ") || undefined });
	}
}

function templates(category: string, entries: [name: string, template: string, preview: string, keywords?: string][]): void {
	for (const [name, template, preview, keywords] of entries) {
		list.push({ name: "\\" + name, template: "\\" + template, preview, category, keywords });
	}
}

symbols(
	"Greek",
	`alpha, beta, gamma, delta, epsilon, varepsilon, zeta, eta, theta, vartheta, iota, kappa, varkappa, lambda, mu, nu, xi, pi, varpi,
	rho, varrho, sigma, varsigma, tau, upsilon, phi, varphi, chi, psi, omega, digamma,
	Gamma, Delta, Theta, Lambda, Xi, Pi, Sigma, Upsilon, Phi, Psi, Omega`,
);
symbols(
	"Operator",
	`pm plus minus, mp minus plus, times multiply, div divide, cdot dot multiply, ast star, star, circ compose circle, bullet, oplus xor, ominus, otimes tensor, oslash, odot,
	cap intersection, cup union, uplus, sqcap, sqcup, vee or, wedge and, setminus difference, wr, amalg, dagger, ddagger, ltimes, rtimes, bowtie,
	barwedge, veebar, boxplus, boxtimes, boxminus, boxdot, divideontimes, land and, lor or, lnot not, neg not`,
);
symbols(
	"Relation",
	`leq less equal, geq greater equal, le less equal, ge greater equal, neq not equal, ne not equal, equiv congruent identical, approx approximately, sim similar, simeq, cong congruent,
	propto proportional, ll much less, gg much greater, prec, succ, preceq, succeq, asymp, doteq, models, vdash proves, dashv, Vdash, vDash, perp orthogonal, parallel, nparallel, mid divides, nmid,
	leqslant, geqslant, lesssim, gtrsim, lessgtr, triangleq defined, trianglelefteq normal subgroup, trianglerighteq, triangleleft, triangleright, approxeq, thicksim, backsim,
	nleq, ngeq, nless, ngtr, ncong, nsim, between, because, therefore, coloneqq defined`,
);
symbols(
	"Set",
	`in element, notin not element, ni contains, subset, supset, subseteq subset equal, supseteq superset equal, subsetneq, supsetneq, nsubseteq, nsupseteq, sqsubset, sqsupset, sqsubseteq, sqsupseteq,
	emptyset empty, varnothing empty set, complement, forall all, exists, nexists not exists, Subset, Supset`,
);
symbols(
	"Arrow",
	`to right arrow, gets left arrow, leftarrow, rightarrow, leftrightarrow, Leftarrow, Rightarrow implies, Leftrightarrow iff, longleftarrow, longrightarrow, longleftrightarrow,
	Longleftarrow, Longrightarrow, Longleftrightarrow, implies, impliedby, iff equivalent, mapsto maps, longmapsto, uparrow, downarrow, updownarrow, Uparrow, Downarrow, Updownarrow,
	nearrow, searrow, swarrow, nwarrow, hookrightarrow injection, hookleftarrow, twoheadrightarrow surjection, twoheadleftarrow, rightharpoonup, rightharpoondown, leftharpoonup, leftharpoondown,
	rightleftharpoons equilibrium, leftrightharpoons, rightleftarrows, leftrightarrows, rightrightarrows, leftleftarrows, rightsquigarrow, leadsto, curvearrowright, curvearrowleft, circlearrowright, circlearrowleft,
	nrightarrow, nleftarrow, nRightarrow, nLeftarrow, nLeftrightarrow, dashrightarrow, dashleftarrow, upharpoonright restriction`,
);
symbols(
	"Large operator",
	`int integral, iint double integral, iiint triple integral, oint contour integral, bigcup union, bigcap intersection, bigoplus direct sum, bigotimes, bigodot, bigvee, bigwedge, biguplus, bigsqcup, coprod`,
);
symbols(
	"Function",
	`sin, cos, tan, cot, sec, csc, arcsin, arccos, arctan, sinh, cosh, tanh, coth, exp exponential, log logarithm, ln logarithm, lg, det determinant, dim dimension, ker kernel, hom, deg degree,
	arg argument, max maximum, min minimum, sup supremum, inf infimum, limsup, liminf, gcd, Pr probability, argmax, argmin`,
);
symbols(
	"Symbol",
	`infty infinity, partial derivative, nabla gradient, hbar planck, ell, Re real, Im imaginary, aleph, beth, wp, imath, jmath, angle, measuredangle, sphericalangle, triangle, square, blacksquare qed, Box, Diamond, lozenge, blacklozenge,
	top, bot bottom, flat, natural, sharp, clubsuit, diamondsuit, heartsuit, spadesuit, checkmark, bigstar, prime, backprime, degree, eth, hslash, mho, surd, backslash, S section, circledR, maltese`,
);
symbols("Dots", `dots ellipsis, ldots ellipsis, cdots ellipsis, vdots vertical, ddots diagonal`);
symbols("Delimiter", `langle, rangle, lfloor, rfloor, lceil, rceil, lbrace, rbrace, lvert, rvert, lVert, rVert, vert, Vert norm, ulcorner, urcorner, llcorner, lrcorner`);
symbols("Spacing", `quad space, qquad space`);

// argmax and argmin are not part of MathJax
for (const entry of list) {
	if (entry.name === "\\argmax" || entry.name === "\\argmin") {
		const word = entry.name.slice(4);
		entry.template = `\\operatorname*{arg\\,${word}}_{\${}}`;
		entry.preview = `\\operatorname*{arg\\,${word}}`;
	}
}

templates("Structure", [
	["frac", "frac{${}}{${}}", "\\frac{a}{b}", "fraction"],
	["dfrac", "dfrac{${}}{${}}", "\\dfrac{a}{b}", "fraction display"],
	["tfrac", "tfrac{${}}{${}}", "\\tfrac{a}{b}", "fraction small"],
	["cfrac", "cfrac{${}}{${}}", "\\cfrac{a}{b}", "continued fraction"],
	["binom", "binom{${n}}{${k}}", "\\binom{n}{k}", "binomial choose"],
	["sqrt", "sqrt{${}}", "\\sqrt{x}", "root"],
	["sqrt[n]", "sqrt[${n}]{${}}", "\\sqrt[n]{x}", "root nth"],
	["overline", "overline{${}}", "\\overline{ab}", "bar"],
	["underline", "underline{${}}", "\\underline{ab}"],
	["overbrace", "overbrace{${}}^{${}}", "\\overbrace{a+b}^{n}"],
	["underbrace", "underbrace{${}}_{${}}", "\\underbrace{a+b}_{n}"],
	["overset", "overset{${}}{${}}", "\\overset{!}{=}", "above"],
	["underset", "underset{${}}{${}}", "\\underset{x}{=}", "below"],
	["stackrel", "stackrel{${}}{${}}", "\\stackrel{!}{=}", "above"],
	["overrightarrow", "overrightarrow{${}}", "\\overrightarrow{AB}", "vector"],
	["overleftarrow", "overleftarrow{${}}", "\\overleftarrow{AB}"],
	["xrightarrow", "xrightarrow{${}}", "\\xrightarrow{f}", "arrow label"],
	["xleftarrow", "xleftarrow{${}}", "\\xleftarrow{f}", "arrow label"],
	["substack", "substack{${} \\\\ ${}}", "\\sum_{\\substack{i<n \\\\ j<m}}"],
	["cancel", "cancel{${}}", "\\cancel{x}", "strike"],
	["boxed", "boxed{${}}", "\\boxed{x}", "frame"],
	["phantom", "phantom{${}}", "\\square", "invisible"],
	["tag", "tag{${}}", "(1)", "number"],
	["not", "not${}", "\\not=", "negate"],
	["pmod", "pmod{${n}}", "\\pmod{n}", "modulo"],
	["bmod", "bmod ${}", "a \\bmod b", "modulo"],
]);
templates("Large operator", [
	["sum", "sum_{${i=1}}^{${n}}", "\\sum_{i=1}^{n}", "series"],
	["prod", "prod_{${i=1}}^{${n}}", "\\prod_{i=1}^{n}", "product"],
	["lim", "lim_{${n \\to \\infty}}", "\\lim_{n \\to \\infty}", "limit"],
	["int_a^b", "int_{${a}}^{${b}} ${f(x)} \\,d${x}", "\\int_a^b f(x)\\,dx", "definite integral"],
]);
templates("Accent", [
	["hat", "hat{${}}", "\\hat{x}"],
	["widehat", "widehat{${}}", "\\widehat{xy}"],
	["bar", "bar{${}}", "\\bar{x}", "mean"],
	["vec", "vec{${}}", "\\vec{x}", "vector"],
	["dot", "dot{${}}", "\\dot{x}", "derivative"],
	["ddot", "ddot{${}}", "\\ddot{x}", "derivative"],
	["tilde", "tilde{${}}", "\\tilde{x}"],
	["widetilde", "widetilde{${}}", "\\widetilde{xy}"],
	["check", "check{${}}", "\\check{x}"],
	["breve", "breve{${}}", "\\breve{x}"],
	["acute", "acute{${}}", "\\acute{x}"],
	["grave", "grave{${}}", "\\grave{x}"],
	["mathring", "mathring{${}}", "\\mathring{x}"],
]);
templates("Font", [
	["mathbb", "mathbb{${}}", "\\mathbb{R}", "blackboard real"],
	["mathcal", "mathcal{${}}", "\\mathcal{L}", "calligraphic"],
	["mathfrak", "mathfrak{${}}", "\\mathfrak{g}", "fraktur"],
	["mathscr", "mathscr{${}}", "\\mathscr{F}", "script"],
	["mathbf", "mathbf{${}}", "\\mathbf{x}", "bold"],
	["boldsymbol", "boldsymbol{${}}", "\\boldsymbol{\\alpha}", "bold"],
	["mathrm", "mathrm{${}}", "\\mathrm{d}", "roman upright"],
	["mathit", "mathit{${}}", "\\mathit{x}", "italic"],
	["mathsf", "mathsf{${}}", "\\mathsf{x}", "sans"],
	["mathtt", "mathtt{${}}", "\\mathtt{x}", "mono typewriter"],
	["operatorname", "operatorname{${}}", "\\operatorname{rank}", "function name"],
	["text", "text{${}}", "\\text{text}"],
	["textbf", "textbf{${}}", "\\textbf{text}", "bold"],
	["textit", "textit{${}}", "\\textit{text}", "italic"],
	["color", "color{${red}}{${}}", "\\color{red}{x}"],
	["displaystyle", "displaystyle ${}", "\\displaystyle\\sum"],
	["textstyle", "textstyle ${}", "\\textstyle\\sum"],
]);
templates("Delimiter", [
	["left(", "left( ${} \\right)", "\\left( x \\right)", "parentheses"],
	["left[", "left[ ${} \\right]", "\\left[ x \\right]", "brackets"],
	["left\\{", "left\\\\{ ${} \\right\\\\}", "\\left\\{ x \\right\\}", "braces set"],
	["left|", "left| ${} \\right|", "\\left| x \\right|", "absolute value"],
	["left\\|", "left\\| ${} \\right\\|", "\\left\\| x \\right\\|", "norm"],
	["left<", "left\\langle ${} \\right\\rangle", "\\left\\langle x \\right\\rangle", "inner product"],
	["left", "left${(} ${} \\right${)}", "\\left( x \\right)"],
	["bigl", "bigl${(} ${} \\bigr${)}", "\\bigl( x \\bigr)"],
	["Bigl", "Bigl${(} ${} \\Bigr${)}", "\\Bigl( x \\Bigr)"],
]);
templates("Structure", [["begin", "begin{", "\\begin{matrix}a&b\\\\c&d\\end{matrix}", "environment matrix cases align"]]);

export const COMMANDS: readonly LatexCommand[] = list;

export interface LatexEnvironment {
	name: string;
	body: string;
	preview: string;
}

const matrixBody = "${} & ${} \\\\\n${} & ${}";
const matrixPreview = (name: string) => `\\begin{${name}}a&b\\\\c&d\\end{${name}}`;

export const ENVIRONMENTS: readonly LatexEnvironment[] = [
	...["pmatrix", "bmatrix", "matrix", "vmatrix", "Vmatrix", "Bmatrix", "smallmatrix"].map((name) => ({
		name,
		body: matrixBody,
		preview: matrixPreview(name),
	})),
	{ name: "cases", body: "${} & ${} \\\\\n${} & ${}", preview: "\\begin{cases}a&x>0\\\\b&x\\le0\\end{cases}" },
	{ name: "aligned", body: "${} &= ${} \\\\\n&= ${}", preview: "\\begin{aligned}a&=b\\\\&=c\\end{aligned}" },
	{ name: "align", body: "${} &= ${} \\\\\n&= ${}", preview: "\\begin{aligned}a&=b\\\\&=c\\end{aligned}" },
	{ name: "align*", body: "${} &= ${} \\\\\n&= ${}", preview: "\\begin{aligned}a&=b\\\\&=c\\end{aligned}" },
	{ name: "alignedat", body: "${}", preview: "\\begin{aligned}a&=b\\end{aligned}" },
	{ name: "gather", body: "${} \\\\\n${}", preview: "\\begin{gathered}a\\\\b\\end{gathered}" },
	{ name: "gathered", body: "${} \\\\\n${}", preview: "\\begin{gathered}a\\\\b\\end{gathered}" },
	{ name: "split", body: "${} &= ${} \\\\\n&= ${}", preview: "\\begin{aligned}a&=b\\\\&=c\\end{aligned}" },
	{ name: "equation", body: "${}", preview: "a=b" },
	{ name: "equation*", body: "${}", preview: "a=b" },
	{ name: "multline", body: "${} \\\\\n${}", preview: "a+b" },
	{ name: "array", body: matrixBody, preview: "\\begin{array}{c|c}a&b\\\\c&d\\end{array}" },
	{ name: "subarray", body: "${} \\\\\n${}", preview: "\\begin{subarray}{l}a\\\\b\\end{subarray}" },
].filter(({ name }) => name !== "alignedat");

/** Environments that need an argument after the name. */
export const ENVIRONMENT_ARGUMENTS: Record<string, string> = { array: "{${cc}}", subarray: "{${l}}" };
