"""Read-only audience guard for the approved internal TestFlight release.
No tester/group changes, no invitations, no public submission and no secrets in logs.
"""
import hashlib
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.appstoreconnect.apple.com"
APP_ID = "6829908641"
BUNDLE = "com.gaspardnz.app"
# SHA256 of the two lowercased identity tokens independently confirmed by owner.
# Avoid printing or persisting tester email addresses or names.
APPROVED_NAME_TOKENS = {
    "11716396bc7706926c03207e4ac915facd85b12fdce272cf226e3f091145c6b5",
    "cf6fdebb12a4ed412c296aa7ade5d8476eb4408e693993b8b0bcad82d0dcbf24",
}
def approved_identity(tester):
    a = tester.get("attributes", {})
    name = unicodedata.normalize("NFKD", str(a.get("firstName") or "")+" "+str(a.get("lastName") or ""))
    words = re.findall(r"[a-z]+", "".join(c for c in name.casefold() if not unicodedata.combining(c)))
    hashes = {hashlib.sha256(word.encode()).hexdigest() for word in words}
    return bool(tester.get("id")) and APPROVED_NAME_TOKENS <= hashes

def assess(groups_with_testers):
    approved_ids = set()
    unexpected = 0
    automatic_groups = 0
    internal_groups = 0
    for group, testers in groups_with_testers:
        a = group.get("attributes", {})
        if a.get("isInternalGroup") is not True:
            continue
        internal_groups += 1
        if a.get("hasAccessToAllBuilds") not in (True, False):
            raise ValueError("État de distribution automatique inconnu.")
        automatic = a["hasAccessToAllBuilds"]
        if automatic:
            automatic_groups += 1
        for tester in testers:
            if approved_identity(tester):
                approved_ids.add(tester["id"])
            elif automatic:
                unexpected += 1
    print(f"Groupes internes: {internal_groups}; automatiques: {automatic_groups}; "
          f"identités approuvées distinctes: {len(approved_ids)}; membres automatiques non vérifiés: {unexpected}.", flush=True)
    if len(approved_ids) != 1 or unexpected:
        raise ValueError("Audience privée non prouvée : aucune diffusion automatique autorisée.")
    return approved_ids

def get_token():
    import jwt
    path = os.path.join(os.environ["RUNNER_TEMP"], "appstoreconnect", "private_keys",
                        "AuthKey_"+os.environ["ASC_KEY_ID"]+".p8")
    with open(path, "rb") as file:
        key = file.read()
    now = int(time.time())
    return jwt.encode({"iss":os.environ["ASC_ISSUER_ID"],"iat":now,"exp":now+600,"aud":"appstoreconnect-v1"},
                      key, algorithm="ES256", headers={"kid":os.environ["ASC_KEY_ID"],"typ":"JWT"})

def get(url, token):
    if url.startswith("/v1/"):
        url=API+url
    p=urllib.parse.urlparse(url)
    if p.scheme!="https" or p.netloc!="api.appstoreconnect.apple.com" or not p.path.startswith("/v1/"):
        raise ValueError("Adresse API inattendue.")
    for attempt in range(3):
        try:
            request=urllib.request.Request(url, headers={"Authorization":"Bearer "+token,"Accept":"application/json"})
            with urllib.request.urlopen(request,timeout=35) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in (429,500,502,503,504) or attempt==2:
                raise ValueError(f"Lecture Apple impossible HTTP {error.code}.") from None
        except urllib.error.URLError:
            if attempt==2: raise ValueError("Lecture Apple indisponible.") from None
        time.sleep(5*(attempt+1))
    raise ValueError("Lecture Apple impossible.")

def all_rows(url, token):
    rows=[]
    for _ in range(30):
        result=get(url,token)
        data=result.get("data")
        if not isinstance(data,list):
            raise ValueError("Réponse Apple inattendue.")
        rows.extend(data)
        url=result.get("links",{}).get("next")
        if not url: return rows
    raise ValueError("Liste Apple incomplète.")

def check():
    token=get_token()
    app=get(f"/v1/apps/{APP_ID}", token)["data"]
    if app.get("id")!=APP_ID or app.get("attributes",{}).get("bundleId")!=BUNDLE:
        raise ValueError("Application Apple incorrecte.")
    groups=all_rows(f"/v1/apps/{APP_ID}/betaGroups?limit=200",token)
    groups_with_testers=[]
    for group in groups:
        if group.get("attributes",{}).get("isInternalGroup") is not True: continue
        gid=urllib.parse.quote(group["id"],safe="")
        members=all_rows(f"/v1/betaGroups/{gid}/betaTesters?limit=200",token)
        groups_with_testers.append((group,members))
    approved=assess(groups_with_testers)
    # The upload may auto-distribute to a pre-existing, verified sole-user group.
    # No creation, assignment or invitation is performed by this preflight.
    print("Audience interne vérifiée ; aucune autre invitation ou affectation effectuée.",flush=True)
    return approved

def receipt():
    approved=check()
    version=os.environ["GNZ_RELEASE_VERSION"]; build=os.environ["GNZ_RELEASE_BUILD"]
    query=urllib.parse.urlencode({"filter[app]":APP_ID,"filter[version]":build,"limit":200})
    for attempt in range(16):
        token=get_token()
        rows=all_rows("/v1/builds?"+query,token)
        for row in rows:
            if row.get("attributes",{}).get("version")!=build: continue
            bid=urllib.parse.quote(row["id"],safe="")
            pre=get(f"/v1/builds/{bid}/preReleaseVersion",token)["data"]
            if pre.get("attributes",{}).get("version")!=version: continue
            a=row.get("attributes",{})
            audience=a.get("buildAudienceType")
            state=a.get("processingState")
            if audience is None and state=="PROCESSING": break
            if audience!="INTERNAL_ONLY":
                raise ValueError(f"Apple n'a pas confirmé un build internal-only (état {state}). Ne pas relancer l'upload.")
            print(f"APPLE_RECEIPT build={row['id']} version={version} number={build} audience={audience} processing={state}",flush=True)
            if state in ("INVALID","FAILED"):
                raise ValueError("Apple a rejeté le build ; ne pas relancer sans diagnostic.")
            if state=="VALID":
                groups=all_rows(f"/v1/builds/{bid}/betaGroups?limit=200",token)
                for group in groups:
                    if group.get("attributes",{}).get("isInternalGroup") is not True:
                        raise ValueError("Groupe non interne inattendu ; ne pas distribuer.")
                    members=all_rows(f"/v1/betaGroups/{urllib.parse.quote(group['id'],safe='')}/betaTesters?limit=200",token)
                    if any(member.get("id") not in approved for member in members):
                        raise ValueError("Membre de groupe non autorisé ; ne pas distribuer.")
                detail=get(f"/v1/builds/{bid}/buildBetaDetail",token)["data"]["attributes"]
                print("APPLE_BETA internalBuildState="+str(detail.get("internalBuildState"))+
                      " groups="+str(len(groups)),flush=True)
                return
            break
        if attempt<15:time.sleep(20)
    # A missing receipt is not a permission to repeat the upload.
    raise ValueError("Apple n’a pas confirmé le traitement complet dans le délai. Ne pas relancer l’upload sans vérifier le build.")

if __name__=="__main__":
    try:
        {"check":check,"receipt":receipt}[sys.argv[1]]()
    except (ValueError,KeyError,IndexError) as err:
        print("::error::"+str(err),file=sys.stderr)
        sys.exit(1)
