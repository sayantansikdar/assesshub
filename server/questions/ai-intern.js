// "AI Intern Assessment": 30 aptitude MCQs + 1 coding problem, written in the
// patterns reported for KPMG-style and Big-4 campus online tests (quant,
// data interpretation from tables, logical reasoning, verbal) and the coding
// topics listed for AI engineer interviews (top-k frequent elements).
// The questions are original; expected coding outputs come from the reference solution.

const mcq = (section, text, options, answer, explanation) => ({ section, kind: 'mcq', marks: 1, data: { text, options, answer, explanation } });

const Q = 'Quantitative Aptitude';
const D = 'Data Interpretation';
const L = 'Logical Reasoning';
const V = 'Verbal Ability';

const REVENUE_TABLE = `Revenue of a consulting firm's four service lines (₹ crore):

| Service line | 2023 | 2024 |
|---|---|---|
| Audit | 400 | 440 |
| Tax | 250 | 300 |
| Advisory | 350 | 455 |
| Technology | 200 | 290 |`;

const quant = [
  mcq(Q, 'A, B and C start a business with investments in the ratio 3 : 2 : 1. After 6 months, A withdraws one-third of his investment and B doubles his, while C makes no change. If the profit at the end of the year is ₹1,17,000, what is B\'s share?',
    ['₹45,000', '₹48,000', '₹39,000', '₹54,000'], 3,
    'Capital-months: A = 3×6 + 2×6 = 30, B = 2×6 + 4×6 = 36, C = 1×12 = 12. Ratio 30 : 36 : 12 = 5 : 6 : 2, so B gets 6/13 × 1,17,000 = ₹54,000.'),
  mcq(Q, 'A container holds milk and water in the ratio 5 : 3. When 16 litres of the mixture are removed and replaced with water, the ratio becomes 3 : 5. How many litres did the container hold?',
    ['40 litres', '32 litres', '48 litres', '64 litres'], 0,
    'Milk after replacement = 5/8 × (T − 16). Setting it equal to 3/8 × T gives 5T − 80 = 3T, so T = 40.'),
  mcq(Q, 'A boat covers 30 km downstream in 2 hours and the same distance upstream in 3 hours. What is the speed of the stream?',
    ['2 km/h', '3 km/h', '5 km/h', '2.5 km/h'], 3,
    'Downstream speed = 15 km/h, upstream = 10 km/h. Stream speed = (15 − 10) / 2 = 2.5 km/h.'),
  mcq(Q, 'Two cards are drawn at random, without replacement, from a standard pack of 52. What is the probability that both are face cards (J, Q or K)?',
    ['1/17', '11/221', '9/169', '3/26'], 1,
    'There are 12 face cards: C(12,2) / C(52,2) = 66 / 1326 = 11/221.'),
  mcq(Q, 'Four different novels, three different textbooks and two different magazines are arranged on a shelf so that books of the same type stay together. In how many ways can this be done?',
    ['864', '288', '1728', '3456'], 2,
    'Arrange the 3 groups (3!) and within them (4! × 3! × 2!): 6 × 24 × 6 × 2 = 1728.'),
  mcq(Q, "Riya's salary is 125% of Karan's. Riya saves 40% of her salary and Karan saves 50% of his. If Riya saves ₹15,000 a month, how much does Karan save?",
    ['₹15,000', '₹12,000', '₹18,750', '₹12,500'], 0,
    "Riya's salary = 15,000 / 0.4 = ₹37,500, so Karan's = 37,500 / 1.25 = ₹30,000 and he saves 50% = ₹15,000."),
  mcq(Q, 'Three friends travel the same distance at speeds in the ratio 2 : 3 : 4. Together their travel times add up to 130 minutes. How long does the fastest take?',
    ['30 minutes', '40 minutes', '60 minutes', '26 minutes'], 0,
    'Time is inversely proportional to speed: 1/2 : 1/3 : 1/4 = 6 : 4 : 3. The fastest takes 3/13 × 130 = 30 minutes.'),
  mcq(Q, 'What is the compound interest on ₹20,000 at 10% per annum, compounded annually, for 3 years?',
    ['₹6,000', '₹6,200', '₹7,320', '₹6,620'], 3,
    'Amount = 20,000 × 1.1³ = 26,620, so CI = ₹6,620.'),
  mcq(Q, 'A can finish a task in 10 days and B in 15 days. They work together for 3 days, after which A leaves. How many more days does B need to finish the task?',
    ['6 days', '9 days', '7.5 days', '5 days'], 2,
    'Together they do 1/10 + 1/15 = 1/6 per day, so 3 days complete 1/2. B finishes the other half in 15/2 = 7.5 days.'),
  mcq(Q, 'A trader sells two laptops for ₹9,900 each, gaining 10% on one and losing 10% on the other. What is the overall result?',
    ['No profit, no loss', '1% gain', '2% loss', '1% loss'], 3,
    'Cost prices are 9,900/1.1 = 9,000 and 9,900/0.9 = 11,000, totalling 20,000. Selling for 19,800 is a loss of 200, i.e. 1%.'),
];

const di = [
  mcq(D, `${REVENUE_TABLE}\n\nWhich service line grew fastest, in percentage terms, from 2023 to 2024?`,
    ['Audit', 'Tax', 'Advisory', 'Technology'], 3,
    'Growth: Audit 10%, Tax 20%, Advisory 30%, Technology 45%.'),
  mcq(D, `${REVENUE_TABLE}\n\nBy what percentage did the firm's total revenue grow from 2023 to 2024?`,
    ['22.5%', '25%', '21.25%', '23.75%'], 3,
    'Total went from 1,200 to 1,485 crore: 285 / 1,200 = 23.75%.'),
  mcq(D, `${REVENUE_TABLE}\n\nApproximately what share of the firm's 2024 revenue came from Advisory?`,
    ['30.6%', '29.2%', '32.1%', '28.4%'], 0,
    '455 / 1,485 ≈ 30.6%.'),
  mcq(D, `${REVENUE_TABLE}\n\nIf Technology grows in 2025 at the same rate as it did from 2023 to 2024, what will its 2025 revenue be?`,
    ['₹380.0 crore', '₹405.5 crore', '₹435.0 crore', '₹420.5 crore'], 3,
    'Technology grew 45%, so 290 × 1.45 = ₹420.5 crore.'),
  mcq(D, `A fraud-detection model is evaluated on 1,000 transactions:

| | Predicted fraud | Predicted genuine |
|---|---|---|
| Actual fraud | 80 | 40 |
| Actual genuine | 20 | 860 |

What is the model's recall for the fraud class?`,
    ['80.0%', '66.7%', '94.0%', '72.7%'], 1,
    'Recall = TP / (TP + FN) = 80 / 120 ≈ 66.7%. (Precision is 80%, accuracy 94% and F1 ≈ 72.7%.)'),
];

const logical = [
  mcq(L, 'If DATA is coded as 4-1-20-1, how is MODEL coded in the same language?',
    ['13-14-4-5-12', '12-15-4-5-13', '13-15-4-5-12', '13-15-5-4-12'], 2,
    'Each letter is replaced by its position in the alphabet: M=13, O=15, D=4, E=5, L=12.'),
  mcq(L, 'Neha walks 10 km north, turns left and walks 5 km, turns left again and walks 2 km, then turns right and walks 1 km. How far is she from her starting point, and in which direction?',
    ['14 km, North-West', '10 km, North-West', '10 km, North-East', '8 km, West'], 1,
    'She ends 6 km west and 8 km north of the start: √(6² + 8²) = 10 km, towards the north-west.'),
  mcq(L, 'Five colleagues A, B, C, D and E sit in a row facing north. C sits in the middle and B sits immediately to the right of C. A sits at one of the ends, and D does not sit next to C. Who sits at the other end of the row from A?',
    ['B', 'D', 'E', 'Cannot be determined'], 1,
    'C is 3rd and B is 4th. D cannot be 2nd or 4th, so D takes an end. A has the other end, which leaves E in 2nd place.'),
  mcq(L, 'Five colleagues A, B, C, D and E sit in a row facing north. C sits in the middle and B sits immediately to the right of C. A sits at one of the ends, and D does not sit next to C. Who sits immediately to the left of C?',
    ['A', 'D', 'E', 'Cannot be determined'], 2,
    'A and D occupy the two ends and B is 4th, so the 2nd seat, immediately left of C, must be E.'),
  mcq(L, 'A is the brother of B. B is the daughter of C. D is the father of C. How is A related to D?',
    ['Son', 'Nephew', 'Grandfather', 'Grandson'], 3,
    "A is C's son (B's brother), and D is C's father, so A is D's grandson."),
  mcq(L, 'Find the next number in the series: 3, 10, 29, 66, 127, ?',
    ['216', '220', '218', '214'], 2,
    'The terms are n³ + 2 for n = 1, 2, 3…: the next is 6³ + 2 = 218.'),
  mcq(L, 'Statements: Some analysts are engineers. All engineers are graduates.\nConclusions: I. Some analysts are graduates. II. All graduates are engineers.\n\nWhich conclusion follows?',
    ['Only I follows', 'Only II follows', 'Both follow', 'Neither follows'], 0,
    'The analysts who are engineers must be graduates, so I follows. II reverses "all engineers are graduates" and does not follow.'),
  mcq(L, 'Statement: "Interns must submit a weekly report so that managers can track their progress."\nAssumptions: I. A weekly report reflects an intern\'s progress. II. Managers want to track the progress of interns.\n\nWhich assumptions are implicit?',
    ['Only I', 'Only II', 'Both I and II', 'Neither'], 2,
    'The rule only makes sense if reports show progress (I) and managers want to follow it (II).'),
  mcq(L, 'Consider the numbers 482, 517, 936, 265 and 743. If the digits of each number are rearranged in ascending order, which original number becomes the largest?',
    ['936', '482', '743', '265'], 0,
    'They become 248, 157, 369, 256 and 347. The largest, 369, comes from 936.'),
  mcq(L, 'Consider the numbers 482, 517, 936, 265 and 743. If the first and last digits of each number are swapped, how many of the new numbers are odd?',
    ['1', '2', '3', '4'], 2,
    'The new numbers are 284, 715, 639, 562 and 347; three of them (715, 639, 347) are odd.'),
];

const verbal = [
  mcq(V, 'Choose the word closest in meaning to METICULOUS.',
    ['Thorough', 'Careless', 'Hasty', 'Generous'], 0,
    'Meticulous means showing great attention to detail.'),
  mcq(V, 'Choose the word opposite in meaning to AMBIGUOUS.',
    ['Vague', 'Obscure', 'Explicit', 'Doubtful'], 2,
    'Ambiguous means open to more than one interpretation; explicit means clearly stated.'),
  mcq(V, 'Identify the part of the sentence that contains an error:\n"Each of the analysts / have submitted their / quarterly report on time."',
    ['Each of the analysts', 'have submitted their', 'quarterly report on time', 'No error'], 1,
    '"Each" is singular, so it takes "has submitted", not "have submitted".'),
  mcq(V, 'Fill in the blank: The board was reluctant to ____ the proposal without a detailed risk assessment.',
    ['approve', 'approval', 'approving', 'approved'], 0,
    '"Reluctant to" is followed by the base form of a verb: "to approve".'),
  mcq(V, 'Passage: Automating routine reconciliation tasks freed the audit team to spend more time on judgement-heavy areas such as revenue recognition. However, the team noted that the automated tools still needed periodic validation, because errors in the source data could pass through unnoticed.\n\nWhich statement is best supported by the passage?',
    ['Automation removed the need for human review.', 'Automation shifted effort towards higher-judgement work but still needs oversight.', 'Errors in the source data were eliminated.', 'Revenue recognition was fully automated.'], 1,
    'The passage says time moved to judgement-heavy work, and that tools still need validation because data errors can slip through.'),
];

// ---- coding: top-k frequent elements

function topK(input) {
  const [n, k, ...rest] = input.trim().split(/\s+/).map(Number);
  const freq = new Map();
  for (const x of rest.slice(0, n)) freq.set(x, (freq.get(x) || 0) + 1);
  return [...freq].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, k).map(([v]) => v).join(' ');
}

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function topKProblem() {
  const rand = mulberry32(2026);
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const make = (n, k, gen) => `${n} ${k}\n${Array.from({ length: n }, gen).join(' ')}`;
  // Skewed values so frequencies differ but ties still occur.
  const skewed = () => Math.floor(Math.pow(rand(), 3) * 500) - 250;
  const cases = (inputs) => inputs.map((input) => ({ input, output: topK(input) }));
  return {
    title: 'Top-K Frequent Elements',
    statement:
      'An analytics service logs the ID of every event it receives. Given the list of `n` event IDs, print the `k` IDs that occur **most often**.\n\n' +
      'Order the output by frequency, highest first. When two IDs occur equally often, the **smaller ID comes first**.',
    input_format: 'The first line contains two integers `n` and `k`.\nThe second line contains `n` space-separated integers, the event IDs.',
    output_format: 'Print the `k` most frequent IDs on one line, separated by spaces.',
    constraints: '1 ≤ n ≤ 10^5\n1 ≤ k ≤ number of distinct IDs\n−10^9 ≤ ID ≤ 10^9',
    time_limit_ms: 2000,
    samples: cases(['8 2\n1 1 1 2 2 3 3 4', '6 3\n5 -1 5 -1 7 9']),
    hidden: cases([
      '1 1\n42',
      '5 5\n9 8 7 6 5',
      '7 1\n4 4 -4 -4 -4 4 0',
      '6 2\n1000000000 -1000000000 1000000000 -1000000000 3 3',
      make(1000, 10, () => int(1, 50)),
      make(100000, 25, skewed),
      make(100000, 1, () => int(-1e9, 1e9)),
      make(100000, 100, () => int(0, 99)),
    ]),
    starter: {
      python: `import sys


def top_k(ids, k):
    # TODO: return the k most frequent IDs (ties: smaller ID first)
    return []


def main():
    data = sys.stdin.read().split()
    n, k = int(data[0]), int(data[1])
    ids = list(map(int, data[2:2 + n]))
    print(*top_k(ids, k))


if __name__ == "__main__":
    main()
`,
      javascript: `const data = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
const [n, k] = data;
const ids = data.slice(2, 2 + n);

function topK(ids, k) {
  // TODO: return the k most frequent IDs (ties: smaller ID first)
  return [];
}

console.log(topK(ids, k).join(' '));
`,
      cpp: `#include <bits/stdc++.h>
using namespace std;

vector<long long> topK(const vector<long long>& ids, int k) {
    // TODO: return the k most frequent IDs (ties: smaller ID first)
    return {};
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, k;
    cin >> n >> k;
    vector<long long> ids(n);
    for (auto& x : ids) cin >> x;
    vector<long long> ans = topK(ids, k);
    for (size_t i = 0; i < ans.size(); i++) cout << (i ? " " : "") << ans[i];
    cout << "\\n";
    return 0;
}
`,
      java: `import java.io.*;
import java.util.*;

public class Main {
    static List<Long> topK(long[] ids, int k) {
        // TODO: return the k most frequent IDs (ties: smaller ID first)
        return new ArrayList<>();
    }

    public static void main(String[] args) throws IOException {
        String[] t = new String(System.in.readAllBytes()).trim().split("\\\\s+");
        int n = Integer.parseInt(t[0]), k = Integer.parseInt(t[1]);
        long[] ids = new long[n];
        for (int i = 0; i < n; i++) ids[i] = Long.parseLong(t[i + 2]);
        StringBuilder sb = new StringBuilder();
        for (long v : topK(ids, k)) sb.append(sb.length() > 0 ? " " : "").append(v);
        System.out.println(sb);
    }
}
`,
    },
  };
}

export const aiInternTest = {
  key: 'ai-intern-assessment-v1',
  test: {
    title: 'AI Intern Assessment — Aptitude & Coding',
    description: 'Practice test modelled on Big-4 (e.g. KPMG) AI/data intern online assessments: 30 aptitude questions across quantitative ' +
      'aptitude, data interpretation, logical reasoning and verbal ability, followed by one coding problem. No negative marking.',
    duration_min: 60,
    negative_mark: 0,
    max_violations: 3,
  },
  questions: [
    ...quant,
    ...di,
    ...logical,
    ...verbal,
    { section: 'Coding', kind: 'coding', marks: 20, data: topKProblem() },
  ],
};
