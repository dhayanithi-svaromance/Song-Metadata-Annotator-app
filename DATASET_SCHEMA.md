# Corpus & Annotation Schema (`Annotator v4`)

This document specifies the data model, distributed collection workflow, and dataset export format implemented in [`database.py`](database.py) and [`merge_tool.py`](merge_tool.py) for building Carnatic and Tamil Pann MIR corpora.

## 1. Distributed Collection & Inter-Annotator Design

- Each annotator works offline in an isolated SQLite database (`{username}.db`), while `admin.db` serves as the account registry.
- Audio files are hashed (`songs.file_hash`, MD5) at scan time so identical recordings collected across annotators or pendrives are matched deterministically.
- Running `python merge_tool.py --input ./collected_dbs/ --output master.db` consolidates all databases, remaps per-annotator IDs, flags multi-annotator tracks (`annotator_count`, `inter_annotator`), and exports `master_export.csv` and `master_export.yaml`.

## 2. SQLite Tables (`database.py`)

| Table | Purpose | Key Fields |
|---|---|---|
| `users` | Annotator & admin accounts | `id`, `username`, `role`, `created_at` |
| `songs` | Audio inventory & corpus metadata | `song_id` (e.g. `SEL_PANN_MS001`), `tag` (`PANN` / `CARN`), `file_hash`, `duration_sec`, `status`, `verified` |
| `annotations` | Song-level musicological labels (unique per `song_id, annotator_id`) | `ragam`, `thalam`, `pann`, `mozhi`, `song_type`, `instruments`, `melam_number`, `kalam`, `notes`, `time_spent_sec` |
| `element_tags` | Multi-range form-element timestamps | `element_type` (`alapana`, `niraval`, `kalpanaswaram`, `sangathi`), `subtype` (`Full`/`Short`/`Brief`), `start_time`, `end_time` |
| `motif_tags` | Recurring melodic *prayoga* / motif intervals | `start_time`, `end_time`, `motif_layers` |
| `emotion_tags` | Time-aligned affective / *rasa* labels | `start_time`, `end_time`, `emotion_primary`, `emotion_2nd`, `emotion_3rd` |

## 3. Research Use Cases

- **Multi-annotator agreement studies:** Comparing `element_tags`, `motif_tags`, and `emotion_tags` intervals across annotators matched by `file_hash`.
- **Supervised Pann / Raga & structural segmentation:** Aligning `ragam` / `pann` labels and section boundaries (`alapana`, `niraval`, `kalpanaswaram`, `sangathi`) with $f_0$ and acoustic features.
