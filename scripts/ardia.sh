#! /bin/bash
# Open the Chrome Web Store page of each missing Ardia extension, to add by hand.
# Needs Ardia running with its Command Line plugin on. Safe to re-run.
status=0

for id in \
    aeblfdkhhhdcdjpifhhbdiojplfjncoa `# 1Password` \
    fcoeoabgfenejglbffodgkkbkcdhcgfn `# Claude` \
    hehggadaopoacecdllhhajmbjkdcmajg `# ChatGPT` \
    jfgfiigpkhlkbnfnbobbkinehhfdhndo `# Page Assist`; do
    ardia call extensions.install -p webStore="$id" || status=1
done

exit $status
