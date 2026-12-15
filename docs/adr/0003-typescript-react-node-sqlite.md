# TypeScript end to end: React app, Node server, SQLite

The app is React (as an installable web app) and the server is Node, both in TypeScript, so the Title, Listing, Chapter and Release shapes are defined once and shared. The server stores the Library and Reading Positions in SQLite, which fits one user and needs no database server; downloaded files live in each device's browser storage.

## Considered Options

- Python server: good scraping and parsing libraries, but two languages and duplicated data definitions for a one-person project.
