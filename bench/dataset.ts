/**
 * A small retrieval benchmark. Each fact is stored as one memory file, and each
 * question names the file that should come back. Keyword questions reuse a word
 * from the fact; paraphrase questions deliberately do not.
 */
import type { DurableSector, Kind } from "../src/index.ts";

export type Fact = {
  fileId: string;
  sector: DurableSector;
  kind: Kind;
  facts: string[];
  aliases: string[];
};

export type Question = {
  text: string;
  expect: string;
  style: "keyword" | "paraphrase";
};

export const facts: Fact[] = [
  {
    fileId: "dining",
    sector: "knowledge/preferences/",
    kind: "preference",
    facts: ["Loves pasta; stated on 2026-09-15."],
    aliases: ["pasta", "takeout", "dining"],
  },
  {
    fileId: "coffee",
    sector: "knowledge/preferences/",
    kind: "preference",
    facts: ["Drinks espresso with no sugar."],
    aliases: ["coffee", "espresso"],
  },
  {
    fileId: "seating",
    sector: "knowledge/preferences/",
    kind: "preference",
    facts: ["Prefers an aisle seat on long flights."],
    aliases: ["seat", "flight"],
  },
  {
    fileId: "maya",
    sector: "entities/people/",
    kind: "person",
    facts: ["Maya is the user's sister; lives in Lisbon."],
    aliases: ["maya", "sister"],
  },
  {
    fileId: "sam",
    sector: "entities/people/",
    kind: "person",
    facts: ["Sam handles the invoices and the monthly close."],
    aliases: ["sam", "invoices"],
  },
  {
    fileId: "acme",
    sector: "entities/orgs/",
    kind: "organization",
    facts: ["Acme Corp is the client on the billing migration."],
    aliases: ["acme"],
  },
  {
    fileId: "northwind",
    sector: "entities/orgs/",
    kind: "organization",
    facts: ["Northwind supplies the office furniture."],
    aliases: ["northwind", "furniture"],
  },
  {
    fileId: "flat",
    sector: "knowledge/decisions/",
    kind: "decision",
    facts: ["Decided to take the flat on Rua do Sol."],
    aliases: ["flat", "apartment"],
  },
  {
    fileId: "budget",
    sector: "knowledge/decisions/",
    kind: "decision",
    facts: ["Decided to freeze hiring until the next quarter."],
    aliases: ["hiring", "budget"],
  },
  {
    fileId: "gate",
    sector: "knowledge/facts/",
    kind: "fact",
    facts: ["The building gate code changes on the first of the month."],
    aliases: ["gate", "code"],
  },
  {
    fileId: "wifi",
    sector: "knowledge/facts/",
    kind: "fact",
    facts: ["The office wifi is called Harbour-Guest."],
    aliases: ["wifi", "network"],
  },
  {
    fileId: "relocation",
    sector: "workstreams/active/",
    kind: "workstream",
    facts: ["Moving to Lisbon in March; shipping the furniture."],
    aliases: ["move", "relocation"],
  },
  {
    fileId: "migration",
    sector: "workstreams/active/",
    kind: "workstream",
    facts: ["Migrating the billing service off the old database."],
    aliases: ["migration", "billing"],
  },
  {
    fileId: "launch",
    sector: "workstreams/completed/",
    kind: "workstream",
    facts: ["Shipped the v2 launch in August."],
    aliases: ["launch", "v2"],
  },
  {
    fileId: "landlord",
    sector: "comms/phone/",
    kind: "conversation",
    facts: ["Called the landlord about the broken boiler."],
    aliases: ["landlord", "boiler"],
  },
  {
    fileId: "dentist",
    sector: "comms/phone/",
    kind: "conversation",
    facts: ["Rang the dentist to move the checkup to Friday."],
    aliases: ["dentist", "checkup"],
  },
];

export const questions: Question[] = [
  // Keyword: a word from the fact or its aliases.
  { text: "takeout", expect: "dining", style: "keyword" },
  { text: "espresso", expect: "coffee", style: "keyword" },
  { text: "maya", expect: "maya", style: "keyword" },
  { text: "acme", expect: "acme", style: "keyword" },
  { text: "hiring", expect: "budget", style: "keyword" },
  { text: "wifi", expect: "wifi", style: "keyword" },
  { text: "boiler", expect: "landlord", style: "keyword" },
  { text: "v2", expect: "launch", style: "keyword" },
  { text: "furniture", expect: "northwind", style: "keyword" },
  { text: "migration", expect: "migration", style: "keyword" },

  // Paraphrase: no word shared with the fact.
  { text: "What food does the user enjoy?", expect: "dining", style: "paraphrase" },
  { text: "How does the user take their morning drink?", expect: "coffee", style: "paraphrase" },
  { text: "Where does the user's sister live?", expect: "maya", style: "paraphrase" },
  { text: "Who is responsible for the monthly close?", expect: "sam", style: "paraphrase" },
  { text: "Which company is the client on the billing work?", expect: "acme", style: "paraphrase" },
  { text: "Which home did the user choose?", expect: "flat", style: "paraphrase" },
  { text: "What is the user doing about the office move?", expect: "relocation", style: "paraphrase" },
  { text: "What did the user ship in August?", expect: "launch", style: "paraphrase" },
  { text: "Who did the user call about the heating?", expect: "landlord", style: "paraphrase" },
  { text: "Where does the user prefer to sit on a plane?", expect: "seating", style: "paraphrase" },
];
