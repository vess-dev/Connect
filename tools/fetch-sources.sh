#!/bin/sh
# Downloads the open word data that tools/build.mjs mines into tools/sources (or the folder given).
# About 40 MB. Nothing here is needed to play or host the game: js/bank.js is already built.
set -eu
DIR="${1:-$(dirname "$0")/sources}"
mkdir -p "$DIR"
get() { if [ ! -s "$DIR/$2" ]; then echo "fetching $2"; curl -fsSL --retry 2 -o "$DIR/$2" "$1"; fi; }
get https://raw.githubusercontent.com/dolph/dictionary/master/enable1.txt enable1.txt
get https://norvig.com/ngrams/count_1w.txt count_1w.txt
get https://norvig.com/ngrams/count_2w.txt count_2w.txt
get https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt en_50k.txt
get https://raw.githubusercontent.com/cmusphinx/cmudict/master/cmudict.dict cmudict.dict
get https://raw.githubusercontent.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words/master/en badwords.txt
if [ ! -f "$DIR/dict/data.noun" ]; then
  echo "fetching WordNet 3.0"
  curl -fsSL --retry 2 -o "$DIR/WNdb-3.0.tar.gz" https://wordnetcode.princeton.edu/3.0/WNdb-3.0.tar.gz
  tar -xzf "$DIR/WNdb-3.0.tar.gz" -C "$DIR" && rm "$DIR/WNdb-3.0.tar.gz"
fi
echo "sources ready in $DIR"
