% The score that comes with ClefNotes. Rebuild with: lilypond -o public/example scripts/example/passion.ly
\version "2.24.0"
\pointAndClickOff
\header { title = "O Haupt voll Blut und Wunden" subtitle = "from the St Matthew Passion" composer = "J. S. Bach" tagline = ##f }
\paper { #(set-paper-size "a4") indent = 22\mm ragged-last-bottom = ##t }
#(set-global-staff-size 21)

global = { \key d \minor \time 4/4 \partial 4 }

soprano = \relative a' { \global
  \repeat volta 2 { a4 | d c bes a | g2 a4 e' | f f e8 d e4 | d2. }
  f4 | e8 d c4 d e | f2 f4 c | d c bes8 a bes4 | a2.
  f'4 | e8 f g4 f e | d2 e4 a, | bes a g c | a2. \bar "|." }
alto = \relative f' { \global
  \repeat volta 2 { f4 | f8 g a4 d,8 e f4 | f e f a | a a a a8 g | f2. }
  a4 | g g8 f f4 bes | bes a8 g a4 a | a8 g a4 g8 fis g4 | fis2.
  g4 | g c c c | c b c f,8 e | d e f4 f e | f2. }
tenor = \relative d' { \global
  \repeat volta 2 { d4 | d8 e f4 g c, | d c c e | e d d cis | a2. }
  d8 c | bes4 c c bes8 c | d4 c8 bes c4 f8 es | d4 d d d | d2.
  d4 | c8 d e4 f g | a g g c, | bes c c8 bes16 a g8 c | c2. }
bass = \relative d' { \global
  \repeat volta 2 { d8 c | bes4 a g f | bes, c f cis | d8 e f g a4 a, | d2. }
  d4 | g a bes8 a g4 | f2 f4 f | bes fis g g, | d'2.
  b4 | c c'8 b a4 g | f g c, f | g a8 bes c4 c, | f2. }

one = \lyricmode { O Haupt voll Blut und Wun -- den, voll Schmerz und vol -- ler Hohn, }
two = \lyricmode { O Haupt, zum Spott ge -- bun -- den mit ei -- ner Dor -- nen -- kron, }
after = \lyricmode { O Haupt, sonst schön ge -- zie -- ret mit höch -- ster Ehr und Zier, jetzt a -- ber hoch schim -- pfie -- ret, ge -- grü -- ßet seist du mir! }

\score {
  \new ChoirStaff <<
    \new Staff \with { instrumentName = \markup \right-column { Soprano Alto } } <<
      \clef treble
      \tempo 4 = 76
      \new Voice = "s" { \voiceOne \soprano }
      \new Voice = "a" { \voiceTwo \alto }
    >>
    \new Lyrics \lyricsto "s" { \one \after }
    \new Lyrics \lyricsto "s" { \two }
    \new Staff \with { instrumentName = \markup \right-column { Tenor Bass } } <<
      \clef bass
      \new Voice = "t" { \voiceOne \tenor }
      \new Voice = "b" { \voiceTwo \bass }
    >>
  >>
  \layout { \context { \Lyrics \override VerticalAxisGroup.staff-affinity = #UP } }
}
