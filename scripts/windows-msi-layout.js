'use strict';

const fs = require('node:fs');
const path = require('node:path');

const [source, version, output] = process.argv.slice(2);
if (!source || !output || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error('Expected payload directory, three-part version, and WiX output path');
}

const xml = (value) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
let sequence = 0;
const refs = [];

function directoryContents(folder, root = false) {
  return fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map((entry) => {
    const id = ++sequence;
    const location = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      return `<Directory Id="Directory${id}" Name="${xml(entry.name)}">${directoryContents(location)}</Directory>`;
    }
    if (!entry.isFile()) throw new Error('Unexpected packaging entry: ' + location);
    refs.push(`<ComponentRef Id="Component${id}"/>`);
    const shortcut = root && entry.name === 'Multi-AI Studio.exe'
      ? '<Shortcut Id="StudioStart" Directory="ProgramMenuFolder" Name="Multi-AI Studio" WorkingDirectory="INSTALLFOLDER" Advertise="yes"/>'
      : '';
    return `<Component Id="Component${id}" Guid="*"><File Id="File${id}" Source="${xml(location)}" KeyPath="yes">${shortcut}</File></Component>`;
  }).join('\n');
}

const contents = directoryContents(path.resolve(source), true);
fs.writeFileSync(output, `<?xml version="1.0" encoding="UTF-8"?>
<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">
  <Package Name="Multi-AI Studio" Manufacturer="Multi-AI Studio" Version="${version}" UpgradeCode="92139C4A-F45D-40A6-8A9C-9F4C1CDE60FB" Scope="perUser">
    <MajorUpgrade DowngradeErrorMessage="A newer Multi-AI Studio is installed." />
    <MediaTemplate EmbedCab="yes" CompressionLevel="high"/>
    <StandardDirectory Id="ProgramMenuFolder"/>
    <StandardDirectory Id="LocalAppDataFolder">
      <Directory Id="ProgramsFolder" Name="Programs">
        <Directory Id="INSTALLFOLDER" Name="Multi-AI Studio">
${contents}
        </Directory>
      </Directory>
    </StandardDirectory>
    <Feature Id="Studio" Title="Multi-AI Studio" Level="1">
${refs.join('\n')}
    </Feature>
  </Package>
</Wix>
`);
