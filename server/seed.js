import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { hashPassword } from './auth.js';
import { aiInternTest } from './questions/ai-intern.js';

// Deterministic PRNG so hidden test cases are identical on every seed.
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Expected outputs come from reference solutions, never typed by hand.
function cases(inputs, solve) {
  return inputs.map((input) => ({ input, output: String(solve(input)) }));
}

function secondLargest(input) {
  const [n, ...rest] = input.trim().split(/\s+/).map(Number);
  const distinct = [...new Set(rest.slice(0, n))].sort((a, b) => b - a);
  return distinct.length > 1 ? distinct[1] : -1;
}

function longestUnique(input) {
  const s = input.trim();
  const last = new Map();
  let best = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (last.has(s[i]) && last.get(s[i]) >= start) start = last.get(s[i]) + 1;
    last.set(s[i], i);
    best = Math.max(best, i - start + 1);
  }
  return best;
}

function secondLargestProblem() {
  const rand = mulberry32(42);
  const big = 50_000;
  const randomBig = `${big}\n${Array.from({ length: big }, () => Math.floor(rand() * 1e9)).join(' ')}`;
  const sameBig = `${big}\n${Array(big).fill(42).join(' ')}`;
  const ascending = `${big}\n${Array.from({ length: big }, (_, i) => i).join(' ')}`;
  return {
    title: 'Second Largest Distinct',
    statement:
      'You are given an array of `n` non-negative integers. Print the **second largest distinct** value in the array.\n\n' +
      'If the array has fewer than two distinct values, print `-1`.',
    input_format: 'The first line contains an integer `n`.\nThe second line contains `n` space-separated integers.',
    output_format: 'Print a single integer: the second largest distinct value, or `-1`.',
    constraints: '1 ≤ n ≤ 10^5\n0 ≤ a[i] ≤ 10^9',
    time_limit_ms: 2000,
    samples: cases(['5\n3 8 1 8 6', '3\n4 4 4'], secondLargest),
    hidden: cases(
      ['1\n7', '2\n5 9', '6\n10 10 9 9 8 8', '5\n0 0 0 0 1', '4\n1000000000 999999999 1000000000 1', randomBig, sameBig, ascending],
      secondLargest,
    ),
    starter: {
      python: `import sys


def second_largest(nums):
    # TODO: return the second largest distinct value, or -1
    return -1


def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    nums = list(map(int, data[1:1 + n]))
    print(second_largest(nums))


if __name__ == "__main__":
    main()
`,
      javascript: `const data = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
const n = data[0];
const nums = data.slice(1, 1 + n);

function secondLargest(nums) {
  // TODO: return the second largest distinct value, or -1
  return -1;
}

console.log(secondLargest(nums));
`,
      cpp: `#include <iostream>
#include <vector>
using namespace std;

long long secondLargest(const vector<long long>& nums) {
    // TODO: return the second largest distinct value, or -1
    return -1;
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    cin >> n;
    vector<long long> nums(n);
    for (auto& x : nums) cin >> x;
    cout << secondLargest(nums) << "\\n";
    return 0;
}
`,
      java: `import java.io.*;
import java.util.*;

public class Main {
    static long secondLargest(long[] nums) {
        // TODO: return the second largest distinct value, or -1
        return -1;
    }

    public static void main(String[] args) throws IOException {
        String[] t = new String(System.in.readAllBytes()).trim().split("\\\\s+");
        int n = Integer.parseInt(t[0]);
        long[] nums = new long[n];
        for (int i = 0; i < n; i++) nums[i] = Long.parseLong(t[i + 1]);
        System.out.println(secondLargest(nums));
    }
}
`,
    },
  };
}

function longestUniqueProblem() {
  const rand = mulberry32(7);
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const randomString = (len, alphabet) => Array.from({ length: len }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
  return {
    title: 'Longest Unique Substring',
    statement:
      'Given a string `s` of lowercase English letters, find the length of the longest **contiguous substring** ' +
      'in which no character repeats.\n\nFor `abcabcbb` the answer is `3` (`abc`).',
    input_format: 'A single line containing the string `s`.',
    output_format: 'Print one integer: the length of the longest substring without repeating characters.',
    constraints: '1 ≤ |s| ≤ 10^5\n`s` contains only lowercase letters a–z',
    time_limit_ms: 2000,
    samples: cases(['abcabcbb', 'bbbbb'], longestUnique),
    hidden: cases(
      ['pwwkew', 'a', 'abba', 'dvdf', 'aab', letters, randomString(60_000, letters), randomString(100_000, 'abc'), letters.repeat(2000)],
      longestUnique,
    ),
    starter: {
      python: `def longest_unique(s):
    # TODO: length of the longest substring without repeating characters
    return 0


s = input().strip()
print(longest_unique(s))
`,
      javascript: `const s = require('fs').readFileSync(0, 'utf8').trim();

function longestUnique(s) {
  // TODO: length of the longest substring without repeating characters
  return 0;
}

console.log(longestUnique(s));
`,
      cpp: `#include <iostream>
#include <string>
using namespace std;

int longestUnique(const string& s) {
    // TODO: length of the longest substring without repeating characters
    return 0;
}

int main() {
    string s;
    cin >> s;
    cout << longestUnique(s) << "\\n";
    return 0;
}
`,
      java: `import java.io.*;

public class Main {
    static int longestUnique(String s) {
        // TODO: length of the longest substring without repeating characters
        return 0;
    }

    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String s = br.readLine().trim();
        System.out.println(longestUnique(s));
    }
}
`,
    },
  };
}

const mcq = (section, text, options, answer, explanation) => ({ section, kind: 'mcq', marks: 1, data: { text, options, answer, explanation } });

function campusDriveQuestions() {
  const Q = 'Quantitative Aptitude';
  const L = 'Logical Reasoning';
  const V = 'Verbal Ability';
  return [
    mcq(Q, 'A train 150 m long passes a pole in 15 seconds. How long will it take to cross a platform 250 m long?',
      ['25 seconds', '30 seconds', '40 seconds', '45 seconds'], 2,
      'Speed = 150 / 15 = 10 m/s. Distance to cross the platform = 150 + 250 = 400 m, so time = 400 / 10 = 40 s.'),
    mcq(Q, "The ratio of A's and B's present ages is 4 : 5. Five years from now the ratio will be 5 : 6. What is A's present age?",
      ['16 years', '20 years', '24 years', '25 years'], 1,
      '(4x + 5) / (5x + 5) = 5 / 6 gives 24x + 30 = 25x + 25, so x = 5 and A = 20.'),
    mcq(Q, 'A shopkeeper marks an item 40% above its cost price and then offers a 25% discount. What is the profit or loss?',
      ['5% profit', '10% profit', '5% loss', '15% profit'], 0,
      'Selling price = 1.40 × 0.75 = 1.05 × cost, a 5% profit.'),
    mcq(Q, 'Pipe A can fill a tank in 12 hours and pipe B in 18 hours. If both are opened together, how long will they take to fill the tank?',
      ['6 hours', '7 hours 12 minutes', '7 hours 30 minutes', '8 hours'], 1,
      'Combined rate = 1/12 + 1/18 = 5/36 per hour, so time = 36/5 = 7.2 hours = 7 h 12 min.'),
    mcq(L, 'Find the next number in the series: 3, 7, 15, 31, 63, ?',
      ['95', '125', '127', '129'], 2,
      'Each term is (previous × 2) + 1: 63 × 2 + 1 = 127.'),
    mcq(L, 'If CAT is coded as DBU, how is MOUSE coded in the same language?',
      ['NPVTF', 'NOVTF', 'LNTRD', 'NPWTF'], 0,
      'Each letter is shifted one place forward: M→N, O→P, U→V, S→T, E→F.'),
    mcq(L, "Pointing to a man, Riya says, \"He is the son of my grandfather's only son.\" How is the man related to Riya?",
      ['Cousin', 'Brother', 'Uncle', 'Nephew'], 1,
      "Riya's grandfather's only son is her father, and her father's son is her brother."),
    mcq(L, 'Statements: All roses are flowers. Some flowers fade quickly.\nConclusions: I. Some roses fade quickly. II. All flowers are roses.\n\nWhich conclusion follows?',
      ['Only I follows', 'Only II follows', 'Both follow', 'Neither follows'], 3,
      'The flowers that fade quickly need not be roses, and "all roses are flowers" does not make all flowers roses.'),
    mcq(V, 'Choose the word closest in meaning to EPHEMERAL.',
      ['Lasting', 'Short-lived', 'Ethereal', 'Essential'], 1,
      'Ephemeral means lasting for a very short time.'),
    mcq(V, 'Fill in the blank: Neither the manager nor the employees ____ aware of the change.',
      ['was', 'were', 'is', 'has been'], 1,
      'With "neither … nor", the verb agrees with the nearer subject, "employees", which is plural.'),
    mcq(V, 'Choose the word opposite in meaning to CANDID.',
      ['Frank', 'Evasive', 'Honest', 'Blunt'], 1,
      'Candid means open and honest; evasive is its opposite.'),
    mcq(V, 'Choose the correctly spelt word.',
      ['Accomodate', 'Acommodate', 'Accommodate', 'Acomodate'], 2,
      'Accommodate has a double "c" and a double "m".'),
    { section: 'Coding', kind: 'coding', marks: 10, data: secondLargestProblem() },
    { section: 'Coding', kind: 'coding', marks: 10, data: longestUniqueProblem() },
  ];
}

function sprintQuestions() {
  const S = 'Aptitude';
  return [
    mcq(S, 'What is 15% of 15% of 400?', ['6', '9', '12', '22.5'], 1, '0.15 × 0.15 × 400 = 9.'),
    mcq(S, 'Find the odd one out: 2, 3, 5, 9, 11, 13', ['3', '9', '11', '13'], 1, 'All the others are prime; 9 = 3 × 3.'),
    mcq(S, 'What is the angle between the hour and minute hands of a clock at 3:15?', ['0°', '7.5°', '15°', '22.5°'], 1,
      'Minute hand at 90°. Hour hand at 90° + 15 × 0.5° = 97.5°. Difference = 7.5°.'),
    mcq(S, 'What is the simple interest on ₹5,000 at 8% per annum for 3 years?', ['₹1,200', '₹1,000', '₹1,260', '₹1,300'], 0,
      'SI = 5000 × 8 × 3 / 100 = ₹1,200.'),
    mcq(S, 'Which word does not belong with the others? Apple, Mango, Potato, Banana', ['Apple', 'Mango', 'Potato', 'Banana'], 2,
      'Potato is a vegetable (a tuber); the rest are fruits.'),
    mcq(S, 'Five workers build a wall in 12 days. How many days would six workers take, working at the same rate?', ['8', '9', '14', '10'], 3,
      'Total work = 5 × 12 = 60 worker-days, so 60 / 6 = 10 days.'),
  ];
}

function insertTest(test, questions) {
  const { lastInsertRowid: testId } = db.prepare(`
    INSERT INTO tests (title, description, duration_min, negative_mark, max_violations, proctoring, show_results, published, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    test.title, test.description, test.duration_min, test.negative_mark, test.max_violations, 1, 1, 1, test.created_at,
  );
  const insert = db.prepare('INSERT INTO questions (test_id, section, kind, position, marks, data) VALUES (?, ?, ?, ?, ?, ?)');
  questions.forEach((q, i) => insert.run(testId, q.section, q.kind, i + 1, q.marks, JSON.stringify(q.data)));
}

const demoTests = () => [
  aiInternTest,
  {
    key: 'campus-drive-2026',
    test: {
      title: 'Campus Drive 2026 — Software Engineer',
      description: 'Round 1 of the campus hiring drive: aptitude (quantitative, logical, verbal) followed by two coding problems. ' +
        'Coding answers are auto-evaluated against hidden test cases.',
      duration_min: 60, negative_mark: 0.25, max_violations: 3,
    },
    questions: campusDriveQuestions(),
  },
  {
    key: 'aptitude-sprint',
    test: { title: 'Aptitude Sprint', description: 'A short 10-minute warm-up with six mixed aptitude questions.', duration_min: 10, negative_mark: 0.25, max_violations: 5 },
    questions: sprintQuestions(),
  },
];

// Adds demo tests this database hasn't seen yet. Each is recorded in seed_log,
// so a test an admin deletes doesn't come back on restart.
function seedDemoTests() {
  const seen = (key) => db.prepare('SELECT 1 FROM seed_log WHERE key = ?').get(key);
  const log = db.prepare('INSERT OR IGNORE INTO seed_log (key, at) VALUES (?, ?)');
  const added = [];
  const base = Date.now(); // one timestamp, so list order follows demoTests() order
  tx(() => {
    demoTests().forEach(({ key, test, questions }, i) => {
      if (seen(key)) return;
      // Databases created before seed_log existed already hold the original tests.
      if (!db.prepare('SELECT 1 FROM tests WHERE title = ?').get(test.title)) {
        insertTest({ ...test, created_at: base - i }, questions);
        added.push(test.title);
      }
      log.run(key, Date.now());
    });
  });
  if (added.length) console.log(`Added demo tests: ${added.join(', ')}`);
}

// The candidate account. Its password comes from CANDIDATE_PASSWORD (generated
// by Render); without it a random one is created and printed once.
const candidate = () => ({
  name: process.env.CANDIDATE_NAME || 'Sayantan Sikdar',
  email: (process.env.CANDIDATE_EMAIL || 'sayantan.sikdar.pg25@nsut.ac.in').toLowerCase(),
  college: process.env.CANDIDATE_COLLEGE || 'Netaji Subhas University of Technology',
});

function seedUsers() {
  const addUser = db.prepare('INSERT INTO users (name, email, college, password, role, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const exists = (email) => db.prepare('SELECT 1 FROM users WHERE email = ?').get(email);

  if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
    const email = process.env.ADMIN_EMAIL || 'admin@assesshub.dev';
    const password = process.env.ADMIN_PASSWORD || 'admin123';
    addUser.run('Placement Admin', email, null, hashPassword(password), 'admin', Date.now());
    console.log(`Created admin ${email} / ${process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD)' : password}`);
  }

  // The old shared demo candidate is retired (its attempts go with it).
  db.prepare("DELETE FROM users WHERE email = 'student@assesshub.dev'").run();

  const c = candidate();
  if (!exists(c.email)) {
    const password = process.env.CANDIDATE_PASSWORD || crypto.randomBytes(9).toString('base64url');
    addUser.run(c.name, c.email, c.college, hashPassword(password), 'student', Date.now());
    console.log(`Created candidate ${c.email} / ${process.env.CANDIDATE_PASSWORD ? '(CANDIDATE_PASSWORD)' : password}`);
  }
}

export function seedIfEmpty() {
  tx(seedUsers);
  seedDemoTests();
}
